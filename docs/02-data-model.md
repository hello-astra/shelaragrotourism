# 2. Data Model (MongoDB)

Conventions used by every collection:

* **Money** is stored as **integers in minor units (paise)**. ₹4,500.00 is stored as `450000`. Formatting happens only at the edges (UI, Excel export).
* **Stay dates** (check-in, check-out, inventory nights) are **date-only strings `YYYY-MM-DD`** in the hotel's local calendar. They sort lexicographically, compare without time-zone bugs and match how the hotel thinks about nights. A *night* is identified by the date the guest sleeps there; a stay `2026-12-24 → 2026-12-27` consumes nights `24, 25, 26`.
* **Instants** (`createdAt`, `paidAt`, `expiresAt`) are BSON `Date` (UTC). Reports that bucket instants by day use the hotel time zone (`settings.hotel.timezone`, default `Asia/Kolkata`).
* `_id` is an ObjectId; references are ObjectIds. Snapshots of display names (category name, room number, guest name) are copied onto bookings so historical records never change when master data changes.

## 2.1 Entity relationships

```mermaid
erDiagram
  USER }o--o{ ROLE : "has roles"
  USER ||--o{ AUTH_SESSION : "refresh tokens"
  USER ||--o{ BOOKING : "books (optional)"
  ROOM_CATEGORY ||--o{ ROOM : contains
  ROOM_CATEGORY ||--o{ INVENTORY_DAY : "one per night"
  ROOM ||--o{ ROOM_NIGHT : "allocated nights"
  ROOM ||--o{ ROOM_BLOCK : "maintenance / owner use"
  ROOM_BLOCK ||--o{ ROOM_NIGHT : "blocked nights"
  BOOKING ||--|{ BOOKING_ROOM : "room lines (embedded)"
  BOOKING_ROOM }o--|| ROOM_CATEGORY : "sold as"
  BOOKING_ROOM }o--o| ROOM : "allocated to"
  BOOKING ||--o{ ROOM_NIGHT : "consumes"
  BOOKING ||--o{ PAYMENT : "payment & refund transactions"
  BOOKING }o--o| COUPON : "redeems"
  INVENTORY_HOLD ||--o| BOOKING : "converted into"
  CHANNEL_CONNECTION ||--o{ CHANNEL_EVENT : "inbound events"
  CHANNEL_CONNECTION ||--o{ CHANNEL_SYNC_LOG : "sync attempts"
  CHANNEL_EVENT }o--o| BOOKING : "creates / modifies / cancels"
  RATE_RULE }o--o{ ROOM_CATEGORY : "applies to"
  BOOKING ||--o{ AUDIT_LOG : "history"
  BOOKING ||--o{ NOTIFICATION : "outbox"
```

## 2.2 Collections

### Identity & access

**`users`** — staff and registered guests.
`name, email (unique, lower-case), phone, passwordHash, roles: string[], status: ACTIVE|DISABLED, lastLoginAt, passwordChangedAt`
Indexes: `email` unique, `phone`.

**`roles`** — `key (unique), name, description, permissions: string[], isSystem, isStaff`.
System roles: `ADMIN` (`*`, staff) and `GUEST` (no staff permissions). Additional staff roles are created from the admin UI.

**`authSessions`** — one document per issued refresh token.
`userId, familyId, tokenHash (unique), audience: web|admin, expiresAt (TTL), rotatedAt, revokedAt, revokedReason, ip, userAgent`.

**`passwordResets`** — `userId, tokenHash (unique), expiresAt (TTL), usedAt`.

### Configuration

**`settings`** — singleton `{ _id: 'global' }` with sections `hotel` (name, timezone, currency, check-in/out times), `booking` (hold minutes, initial status of direct bookings, pending-expiry hours, max advance days, max rooms per booking, auto room assignment, weekend nights, reference prefix), `cancellation` (mode AUTO|REQUEST, fee rules by days before arrival, no-show fee), `payments` (enabled methods, UPI VPA/payee name, guest UPI reference submission), `finance` (period basis, collections basis, advance rule, extra-guest revenue bucket, OTA commission treatment, cash-holder label), `tax` (slabs), `notifications` (staff recipients, reminder time). See [05-financials.md](05-financials.md) for the finance flags.

### Rooms & inventory

**`roomCategories`** — `name, slug (unique), shortDescription, description, images[{url, alt}], amenities[], bedType, sizeSqft, view, baseOccupancy, maxAdults, maxChildren, maxOccupancy, basePrice, weekendPrice?, extraAdultPrice, extraChildPrice, isActive, featured, sortOrder`.

**`rooms`** — `number (unique), categoryId, floor, status: ACTIVE|INACTIVE, housekeeping: CLEAN|DIRTY|INSPECTED, notes`.
`INACTIVE` removes the room from sellable inventory for all future nights (only allowed if that leaves no future night oversold).

**`roomBlocks`** — `roomId, categoryId, startDate, endDate (exclusive), reason: MAINTENANCE|OWNER_USE|OUT_OF_ORDER|OTHER, note, status: ACTIVE|RELEASED`.

**`inventoryDays`** — the category-level sellability ledger, one document per category per night.
`categoryId, date, totalRooms, booked, held, blocked, stopSell, closedToArrival, closedToDeparture, minStay?, maxStay?`
Unique index `(categoryId, date)`. Invariant enforced by every write: `booked + held + blocked ≤ totalRooms`.

**`roomNights`** — the room-level allocation ledger, one document per physical room per night it is allocated or blocked.
`roomId, date, categoryId, kind: BOOKING|BLOCK, bookingId?, bookingRoomId?, blockId?`
Unique index `(roomId, date)` — **the database itself refuses a second allocation of the same room on the same night.**

**`inventoryHolds`** — temporary reservations of category inventory while a guest completes checkout.
`lines[{categoryId, quantity}], checkIn, checkOut, status: ACTIVE|CONVERTED|RELEASED|EXPIRED, expiresAt, tokenHash, userId?, bookingId?`
Index `(status, expiresAt)` for the expiry sweeper.

### Pricing & promotions

**`rateRules`** — `name, type: SEASONAL|DATE_OVERRIDE|OCCUPANCY|LEAD_TIME|LENGTH_OF_STAY, categoryIds[], channels[], startDate?, endDate?, daysOfWeek[], adjustment{kind: SET|PERCENT|AMOUNT, value}, conditions{minOccupancyPct, maxOccupancyPct, minLeadDays, maxLeadDays, minNights}, priority, isActive`.

**`promotions`** — automatically applied offers: `name, slug, description, image, discount{kind: PERCENT|AMOUNT, value, maxAmount}, bookFrom/bookTo, stayFrom/stayTo, minNights, categoryIds[], channels[], showOnWebsite, isActive, priority`.

**`coupons`** — `code (unique, upper-case), description, discount{…}, validFrom, validTo, stayFrom?, stayTo?, minNights?, minAmount?, categoryIds[], channels[], usageLimit?, perGuestLimit?, usedCount, isActive`.

**`couponUsages`** — `couponId, guestKey (normalised email or phone), count` — unique `(couponId, guestKey)`; incremented with a conditional update inside the booking transaction.

### Reservations & money

**`bookings`**

| Field | Notes |
|---|---|
| `ref` | Unique human reference, e.g. `SAT-261119-7KQ2` |
| `source`, `channel`, `createdVia` | `WEBSITE \| ADMIN \| OTA \| LEGACY`; channel `DIRECT \| MAKEMYTRIP \| AGODA \| …`; `GUEST \| STAFF \| INTEGRATION \| IMPORT` |
| `channelRef` | `connectionId, otaReservationId, otaConfirmationCode` — unique `(connectionId, otaReservationId)` |
| `userId`, `guest{name, email, phone, address, city, country}` | Guest snapshot |
| `checkIn`, `checkOut`, `nights`, `adults`, `children` | Booking-level stay |
| `rooms[]` | Lines: `categoryId, categoryName, roomId?, roomNumber?, adults, children, nightly[{date, rate}], extraGuestPerNight, roomCharge, extraGuestCharge, lineTotal` |
| `roomNights` | `rooms.length × nights` (Excel *Total RNS*) |
| `pricing` | `roomCharges, extraGuestCharges, discounts[{type, code, label, amount}], discountTotal, taxes[], taxTotal, grandTotal, rateOverridden` |
| `otaCommission` | `amount, percent, note` — kept separate from revenue |
| `status` + timestamps | `PENDING, CONFIRMED, CHECKED_IN, CHECKED_OUT, CANCELLED, NO_SHOW` |
| `preferredPaymentMethod` | `CASH \| UPI` chosen by the guest |
| `finance` | Denormalised ledger summary recomputed from `payments` in the same transaction: `chargeable, paid, refunded, netPaid, bankAdvance, bankFinal, bankTotal, cashTotal, pendingVerification, balanceDue, refundDue, paymentStatus` |
| `cancellation` | Request + decision: `requestedAt, requestReason, requestStatus, feePercent, fee, reason, cancelledAt, cancelledBy` |
| `remarks[]` | Internal remarks `{text, by, at}`; `specialRequests` from the guest |
| `legacy` | `{ srNo, sheet, remarks }` for rows imported from the Excel register |
| `idempotencyKey` | Unique (sparse) — makes create-booking safe across crashes |
| `version` | Optimistic concurrency (Mongoose `optimisticConcurrency`) |

Indexes: `ref` unique; `(status, checkIn)`; `checkIn`; `checkOut`; `(channelRef.connectionId, channelRef.otaReservationId)` unique partial; `idempotencyKey` unique sparse; `userId`; `guest.phone`; `guest.email`; `createdAt`.

**`payments`** — one document per money movement.
`bookingId, bookingRef, type: PAYMENT|REFUND, method: CASH|UPI|BANK_TRANSFER, collection: BANK|CASH (derived), stage: ADVANCE|FINAL, amount, reference, paidAt, paidOn, status: PENDING_VERIFICATION|VERIFIED|REJECTED|VOIDED, note, recordedBy, submittedByGuest, verifiedBy, verifiedAt, voidedBy, voidReason, idempotencyKey (unique sparse), referenceKey (unique sparse: method + reference while active)`.
Indexes: `bookingId`, `(paidOn, status)`, `(status, createdAt)`.

### Integrations, notifications, audit

**`channelConnections`** — `channel, name, status: DRAFT|ACTIVE|PAUSED|ERROR, credentials (AES-256-GCM encrypted), propertyCode, settings{pushAvailability, pushRates, pushRestrictions, rateAdjustmentPercent, endpointUrl}, mappings[{categoryId, otaRoomTypeCode, otaRatePlanCode, active}], lastSync{…}, health{consecutiveFailures, lastError, lastErrorAt}`.

**`channelEvents`** — inbound inbox: `connectionId, channel, eventId, type: RESERVATION_NEW|RESERVATION_MODIFIED|RESERVATION_CANCELLED, otaReservationId, payload, status: RECEIVED|PROCESSED|FAILED|IGNORED, bookingId, error, attempts`. Unique `(connectionId, eventId)` makes webhook retries harmless.

**`channelSyncLogs`** — `connectionId, direction, operation, status, items, error, attempt, durationMs, startedAt` (TTL 180 days).

**`notifications`** — transactional outbox + in-app inbox: `event, channel: EMAIL|WHATSAPP|IN_APP, audience: GUEST|STAFF, to, subject, body, data, status: PENDING|SENT|FAILED|SKIPPED, attempts, lastError, dedupeKey (unique), readAt`.

**`auditLogs`** — `at, actor{type, userId, name, ip}, action, entityType, entityId, entityRef, summary, changes[{path, before, after}], requestId`. Indexes `(entityType, entityId, at)`, `(at)`, `(actor.userId, at)`.

**`idempotencyKeys`** — `scope, key, requestHash, status: PROCESSING|COMPLETED, responseStatus, responseBody, lockedUntil, expiresAt (TTL 24 h)`; unique `(scope, key)`.

### Website content

**`siteContent`** — singleton `{ _id: 'site', draft, published, publishedAt, publishedBy }`; content holds branding, hero banners, intro, facilities, amenities, gallery, contact, social links, map, SEO and policies. Editors change `draft`; publishing copies it to `published`.
**`posts`** (blog), **`testimonials`**, **`faqs`**, **`feedback`** (guest submissions, moderated), **`enquiries`** (contact form), **`media`** (uploaded images with generated variants).

**`faqs`** also carry the FAQ assistant's training data: `intent` (stable label, e.g. `stay.check-in-out`; FAQs added from the admin get `faq.<id>`), `utterances[]` (other ways guests ask), `keywords[]`, `isQuickReply`. Indexes: unique `intent` (partial, so FAQs stored before these fields existed are skipped) and a weighted text index `faq_text` over `keywords` (3), `question` (2) and `utterances` (1). Any FAQ write publishes `faq.changed`, which retrains the assistant.

**`chatMissedQueries`** — questions neither the FAQs nor the website's data could answer: `query` (normalised: lower-case, single-spaced, unique), `count`, `lastAsked`, `createdAt`. Reviewed through `GET /chat/missed-queries`.
