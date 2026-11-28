# 4. Booking Lifecycle & Inventory Engine

The reservation engine (`apps/server/src/modules/bookings` + `modules/inventory`) is the **only** code that consumes or releases inventory. Website checkouts, admin bookings, OTA reservations and legacy imports all call the same service functions.

## 4.1 Two-level inventory ledger

| Level | Collection | Guards | Why |
|---|---|---|---|
| Category / night | `inventoryDays` | Conditional update: `booked + held + blocked + n ≤ totalRooms` | OTAs and the website sell **room types**, not room numbers. This counter decides whether a stay can be sold at all. |
| Room / night | `roomNights` | Unique index `(roomId, date)` | Two bookings can never be allocated the same physical room on the same night — enforced by MongoDB, not by application code. |

A booking line can be *unallocated* (sold at category level, e.g. an OTA booking before the front desk assigns a room). With `settings.booking.autoAssignRooms` the engine allocates the lowest-numbered room that is free for the whole stay; if fragmentation means no single room is free for every night, the line stays unallocated and is flagged `needsRoomAssignment` — the category counter still guarantees a room exists each night, so the front desk can resolve it with a room move. Check-in requires every line to be allocated.

`inventoryDays` documents are materialised for a rolling horizon (default 400 days) by the maintenance job and lazily for any date a request touches. `totalRooms` is recalculated in the same transaction that activates/deactivates a room, so the counter and the room list never disagree.

## 4.2 Booking state machine

```mermaid
stateDiagram-v2
  [*] --> PENDING: website (UPI advance due, pay-at-hotel booked well ahead, or confirmation required)
  [*] --> CONFIRMED: website (auto-confirm) / admin / OTA
  PENDING --> CONFIRMED: advance verified, guest reconfirms, or staff confirm
  PENDING --> CANCELLED: guest/staff cancels, pending expiry, or released (advance unpaid / not reconfirmed)
  CONFIRMED --> CHECKED_IN: all rooms allocated, on/after check-in date
  CONFIRMED --> CANCELLED: cancellation (policy fee applied)
  CONFIRMED --> NO_SHOW: on/after check-in date (staff, or arrival-day release of unpaid pay-at-hotel bookings)
  CHECKED_IN --> CHECKED_OUT: departure (early departure releases remaining nights)
  CHECKED_OUT --> [*]
  CANCELLED --> [*]
  NO_SHOW --> [*]
```

| Status | Holds inventory? | Revenue | Notes |
|---|---|---|---|
| PENDING | yes | not recognised until confirmed (configurable) | auto-cancelled after `pendingExpiryHours` (0 = never), or at its no-show-protection deadline (§4.10) |
| CONFIRMED | yes | room charges | modifiable |
| CHECKED_IN | yes | room charges | room allocation locked; dates can still be extended |
| CHECKED_OUT | consumed nights only | room charges for nights stayed | early checkout re-prices to nights actually used |
| CANCELLED | released | cancellation fee only | coupon usage restored |
| NO_SHOW | released | no-show fee only | |

## 4.3 Create-booking flow (website)

```mermaid
sequenceDiagram
  participant G as Guest browser
  participant API as API (booking engine)
  participant DB as MongoDB (txn)
  participant Q as Queues

  G->>API: GET /public/availability (dates, guests)
  API->>DB: read inventoryDays + pricing rules
  API-->>G: categories, rooms left, nightly prices
  G->>API: POST /public/holds (categories × qty)
  API->>DB: txn: conditional $inc held on every night
  API-->>G: holdId + holdToken + expiresAt (e.g. 15 min)
  G->>API: POST /public/bookings (Idempotency-Key, holdId, guest, coupon, payment method)
  API->>DB: txn: verify hold ACTIVE & unexpired → held-- booked++ → price server-side → redeem coupon (conditional) → insert booking (unique idempotencyKey, unique ref) → allocate rooms (unique roomId+date) → audit log → outbox rows
  API-->>G: 201 booking ref + price breakdown
  API->>Q: after commit: notifications, channel ARI push, socket events
```

Admin bookings skip the hold (the transaction checks and consumes inventory directly). OTA reservations do the same through the channel reservation processor.

## 4.4 Concurrency protection

1. **Transactions everywhere inventory moves.** `runInTransaction()` starts a snapshot-isolated transaction, retries on `TransientTransactionError`, `UnknownTransactionCommitResult` and allocation duplicate-key races with jittered exponential back-off (max 8 attempts), and aborts cleanly on business errors.
2. **Conditional atomic increments.** Inventory is consumed with
   ```js
   updateMany(
     { categoryId, date: { $in: nights }, stopSell: false,
       $expr: { $lte: [{ $add: ['$booked', '$held', '$blocked', qty] }, '$totalRooms'] } },
     { $inc: { booked: qty } })
   ```
   If `modifiedCount !== nights.length` the transaction aborts with `ROOM_NOT_AVAILABLE` (and returns which nights failed). Two concurrent transactions touching the same night collide on a write conflict; the loser retries against fresh data and fails the condition if the last room is gone.
3. **Unique indexes as the final guard**: `roomNights(roomId, date)`, `bookings.ref`, `bookings.idempotencyKey`, `bookings(channelRef.connectionId, channelRef.otaReservationId)`, `payments.idempotencyKey`, `payments.referenceKey`, `channelEvents(connectionId, eventId)`, `couponUsages(couponId, guestKey)`.
4. **Optimistic concurrency on booking documents** (`version`), so two staff members editing the same booking cannot silently overwrite each other — the second gets `409 BOOKING_VERSION_CONFLICT` and reloads.
5. **Frontend checks are advisory only.** Every availability decision is re-made inside the write transaction.

## 4.5 Holds

* Created by `POST /public/holds` (and internally by the admin wizard when desired). Increment `held` on every night in one transaction.
* `expiresAt = now + settings.booking.holdMinutes` (default 15). The hold token (random, stored hashed) is returned once and is required to convert or release the hold, so holds cannot be hijacked.
* Conversion moves quantity from `held` to `booked` atomically (`$inc: { held: -n, booked: +n }`) — no re-check is needed because the capacity was already reserved.
* The maintenance queue sweeps expired holds every minute (`status ACTIVE → EXPIRED` via a conditional update, then `held -= n`), so a crashed browser never leaks inventory. Converting an expired hold fails with `HOLD_EXPIRED`; the guest is re-quoted.

## 4.6 Idempotency

| Operation | Key | Guard |
|---|---|---|
| Create booking (web/admin) | `Idempotency-Key` header (UUID generated per checkout attempt) | `idempotencyKeys` record (request hash + stored response) **and** unique `bookings.idempotencyKey` |
| Record payment / refund | `Idempotency-Key` header | `idempotencyKeys` + unique `payments.idempotencyKey`; UPI/bank reference uniqueness via `payments.referenceKey` |
| OTA reservation events | adapter-provided event id (or hash of reservation id + version + type) | unique `channelEvents(connectionId, eventId)`; booking unique `(connectionId, otaReservationId)` |
| Background jobs | deterministic BullMQ `jobId` (e.g. `hold-expire:<holdId>`, `notify:<notificationId>`) | job handlers are idempotent (conditional status transitions) |

Replay rules: same key + same payload → the original response is returned with `Idempotent-Replayed: true`; same key + different payload → `422 IDEMPOTENCY_KEY_REUSED`; same key while the first request is still running → `409 IDEMPOTENCY_IN_PROGRESS`. Keys expire after 24 h.

## 4.7 Modifications

All modifications run in one transaction, compute a diff between the old and new night sets per line, and only touch the nights that change:

| Change | Inventory effect |
|---|---|
| Change dates | Release removed nights, consume added nights (conditional). Allocated rooms keep their room when free on the new nights, otherwise the engine re-allocates or flags the line. Retained nights keep their original rate; added nights are priced at today's rates for the booking's channel (staff may override). |
| Add room | Consume nights for the new line; price it; auto-allocate. |
| Remove room | Release the line's nights and room allocation (at least one line must remain). |
| Re-allocate room | Delete the line's `roomNights` and insert the new room's (same category, or category change with counter move). |
| Change occupancy | Re-price extra-guest charges; capacity checked against category limits. |
| Cancel | Release all nights from today onward (past nights of a stay are history); restore coupon usage; compute fee by policy. |
| No-show | Release all nights; apply no-show fee. |
| Early check-out | Release nights after today; re-price to nights used. |

Every modification writes an `auditLogs` entry (field-level diff) and a `BOOKING_MODIFIED` outbox notification, then — after commit — emits a socket event and schedules an ARI push for the affected categories and dates.

## 4.8 Cancellation policy

`settings.cancellation.rules` is an ordered list such as `[{ daysBefore: 7, feePercent: 0 }, { daysBefore: 2, feePercent: 50 }, { daysBefore: 0, feePercent: 100 }]`. The fee is `feePercent × grandTotal` for the first rule whose `daysBefore` is ≤ the days remaining until check-in. `mode: AUTO` cancels guest requests immediately; `mode: REQUEST` records a request that staff approve or reject. Staff cancellations default to the policy fee and may override it with a reason (audited). Any amount paid above the retained fee becomes `refundDue`, settled by recording refund transactions.

## 4.9 Audit trail

`auditLogs` entries are written inside the same transaction as the change: action (`booking.created`, `booking.dates_changed`, `booking.room_assigned`, `payment.recorded`, `payment.voided`, …), actor (staff user, guest, channel connection or system job), request id, and field-level `before/after` changes. The booking detail page shows the full timeline.

## 4.10 No-show protection (website bookings)

A guest who books "pay at hotel" and never arrives costs the hotel nothing to walk away from, while the room is blocked for genuine guests. Website bookings therefore carry a `guarantee` (`modules/bookings/guarantee.ts`), configured in **Admin → Settings → No-show protection** (`settings.guarantee`). Admin and OTA bookings are not affected.

| Guest chooses | Rules |
|---|---|
| **UPI** (`ADVANCE`) | Advance = max(`advancePercent` % of the total, `minAdvance`), whole rupees, capped at the total. The booking is `PENDING` until verified payments reach the advance, then it is confirmed automatically (`securedBy: PAYMENT`). Unpaid after `advanceDueHours` → released (`CANCELLED`, fee 0, `released: ADVANCE_UNPAID`). A submitted UPI reference waiting for verification stops the clock; a rejected one restarts it. Needs the hotel UPI ID — without it, or with both amounts 0, UPI bookings follow the plain booking settings. |
| **Pay at hotel** (`PAY_AT_HOTEL`) | The mobile number must be verified with a one-time WhatsApp code (`payAtHotelOtp`). Limited to `payAtHotelMaxRooms` rooms, `payAtHotelMaxNights` nights and `payAtHotelMaxActive` unpaid pay-at-hotel bookings per number. Booked more than `reconfirmHours` before check-in time → `PENDING`; the guest is sent a confirm/cancel link when the window opens and must reconfirm before `reconfirmDeadlineHours` before check-in, otherwise the booking is released (`released: NOT_RECONFIRMED`). Booked inside the window → confirmed at once. On arrival day, unpaid bookings not checked in by `arrivalReleaseTime` become `NO_SHOW` with no fee (`released: NOT_ARRIVED`). |

* **Repeat offenders.** No-shows and bookings released for not reconfirming are counted per phone (`bookings.phoneKey`, the last 10 digits) and email, excluding OTA bookings. At `noShowLimit`, pay-at-hotel is refused (`422 PAY_AT_HOTEL_NOT_ALLOWED`, `details.reason: NO_SHOW_HISTORY`) and the guest must use the UPI advance. Staff see the count on the booking page.
* **Never released automatically:** bookings with any money paid or awaiting verification, bookings staff confirmed, and bookings staff marked **Hold for late arrival** (`POST /admin/bookings/:id/hold-for-arrival`).
* **Easy cancelling.** Confirmation, pending, reminder and reconfirmation messages carry a link with a booking token (`/booking/<ref>?t=…`, valid until a week after check-out) plus `&action=cancel` / `&action=confirm`. The link opens the booking page; the change itself needs a click there, because WhatsApp previews and email scanners open links automatically. Cancelling an unconfirmed booking with nothing paid is always immediate and free, whatever the cancellation mode.
* **Policy text.** `guaranteePolicyLines(settings)` turns the live settings into plain sentences shown at checkout and on the booking page, so the rules guests read always match the rules the engine applies.
* **Jobs.** The `maintenance:guarantees` job (every 5 minutes) sends reconfirmation requests, releases bookings past their deadline and applies the arrival-day release. Each release re-checks the booking inside its transaction, so a payment or a staff action that lands meanwhile wins.

| Endpoint | Purpose |
|---|---|
| `POST /public/phone-verifications` | Send a 6-digit code on WhatsApp (10 min validity, one resend per 30 s, 5 codes per number per hour). Outside production without WhatsApp configured, the response includes `devCode`. |
| `POST /public/phone-verifications/:id/confirm` | Check the code (5 attempts) → `phoneToken` (30 min) and whether pay-at-hotel is available for this number. |
| `POST /public/bookings` | `phoneToken` is required with `paymentMethod: CASH`. |
| `POST /public/bookings/:ref/reconfirm` | Guest reconfirms (from the reconfirmation window onwards). |
