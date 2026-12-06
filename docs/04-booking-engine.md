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
  [*] --> PENDING: website (if confirmation required)
  [*] --> CONFIRMED: website (auto-confirm) / admin / OTA
  PENDING --> CONFIRMED: staff confirms
  PENDING --> CANCELLED: guest/staff cancels, or pending expiry
  CONFIRMED --> CHECKED_IN: all rooms allocated, on/after check-in date
  CONFIRMED --> CANCELLED: cancellation (policy fee applied)
  CONFIRMED --> NO_SHOW: on/after check-in date
  CHECKED_IN --> CHECKED_OUT: departure (early departure releases remaining nights)
  CHECKED_OUT --> [*]
  CANCELLED --> [*]
  NO_SHOW --> [*]
```

| Status | Holds inventory? | Revenue | Notes |
|---|---|---|---|
| PENDING | yes | not recognised until confirmed (configurable) | auto-cancelled after `pendingExpiryHours` (0 = never) unless a payment was received or is awaiting verification |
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

## 4.10 Website bookings are paid before they are made

There is no payment gateway: guests pay by UPI to the hotel's UPI ID and staff match the transaction reference (UTR) against the bank statement. A website room is booked only once the guest has paid and submitted that reference.

| Guest chooses | Pays by UPI at checkout | Rest |
|---|---|---|
| **Pay by UPI** | the full total | nothing |
| **Pay at the hotel** | an advance: `cashAdvanceBelow` (default ₹1,500) when the total is up to `cashAdvanceThreshold` (₹4,000), `cashAdvanceAbove` (₹2,000) above it, never more than the total (`cashAdvanceAmount`, `packages/shared/src/money.ts`; edited in **Admin → Settings → Payments**) | at the hotel |

1. The guest fills in their details and chooses how to pay. **Continue to payment** re-prices the stay exactly as the server will and extends the room hold (`POST /public/holds/:id/extend`, at most twice `holdMinutes` from creation) so the room is not lost mid-payment.
2. The checkout shows a UPI QR code for the exact amount (it is filled in by the UPI app and cannot be typed by the guest), then asks for the UTR.
3. `POST /public/bookings` must carry `payment: { amount, reference }`. The server recomputes the required amount (`prepayment.ts`) and refuses any other (`409 PAYMENT_AMOUNT_MISMATCH`), a reused reference (`409 DUPLICATE_PAYMENT_REFERENCE`) or a missing hotel UPI ID (`422 ONLINE_PAYMENT_UNAVAILABLE`). Without a payment, no booking is created.
4. The booking is created `PENDING` with `prepaymentRequired` and the payment `PENDING_VERIFICATION`, in one transaction. When staff **verify** it, the booking is confirmed automatically. When staff **reject** it (the money never arrived), the booking is cancelled free of charge and the room released.
5. If the guest paid but the booking could not be made (hold expired, rooms taken, price changed), staff get an in-app/email alert with the UTR and guest contact to book the stay or refund.

Later UPI payments of a balance (`POST /public/bookings/:ref/upi-payment`) must be the exact outstanding balance. Staff, OTA and imported bookings are unaffected.
