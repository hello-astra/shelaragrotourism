# 3. API Reference

> Generated from the route registry by `npm run docs:api`. The interactive OpenAPI 3.1 version (with request schemas) is served at `/api/docs`, and the raw document at `/api/docs/openapi.json`.

## Conventions

| Topic | Rule |
|---|---|
| Base URL | `/api/v1` (breaking changes ship under `/api/v2`) |
| Auth | `Authorization: Bearer <access token>`; refresh with the `hms_rt_<audience>` httpOnly cookie via `POST /auth/refresh` (requires `X-Requested-With`) |
| Staff endpoints | Require an **admin-audience** token from a user whose role is a staff role, plus the listed permission |
| Money | Integers in paise (`450000` = ₹4,500.00) |
| Dates | Stay dates are `YYYY-MM-DD` in the hotel time zone; timestamps are ISO-8601 UTC |
| Idempotency | `Idempotency-Key` header on marked endpoints: same key + same body replays the first response (`Idempotent-Replayed: true`); same key + different body → `422 IDEMPOTENCY_KEY_REUSED`; concurrent duplicate → `409 IDEMPOTENCY_IN_PROGRESS` |
| Errors | `{ "error": { "code": "ROOM_NOT_AVAILABLE", "message": "…", "details": …, "requestId": "…" } }` |
| Pagination | `page` (1-based) and `pageSize` (≤ 200); list responses are `{ items, total, page, pageSize }` |
| Rate limits | Per IP and class (default 300/min; auth 20/15 min; public writes 30/min; exports 10/min; webhooks 600/min) — `RateLimit` headers are returned |
| Guest booking access | `X-Booking-Token` returned by checkout and booking lookup (24 h). Links in guest messages carry a token valid until a week after check-out as `?t=` |
| Content preview | `X-Preview-Token` issued by `POST /admin/content/preview-token` |

### Common error codes

| Code | Status | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Request failed schema validation; `details` lists each issue |
| `UNAUTHENTICATED / TOKEN_EXPIRED / INVALID_TOKEN` | 401 | Missing, expired or invalid access token |
| `FORBIDDEN` | 403 | Authenticated but lacking the permission |
| `ROOM_NOT_AVAILABLE` | 409 | Not enough inventory; `details.nights` lists the nights that failed |
| `ROOM_OCCUPIED` | 409 | The chosen physical room is allocated on some nights |
| `HOLD_EXPIRED` | 409 | The checkout hold expired; search again |
| `BOOKING_VERSION_CONFLICT` | 409 | Someone else changed the booking; reload |
| `DUPLICATE_PAYMENT_REFERENCE` | 409 | The UTR / bank reference is already recorded |
| `DUPLICATE_OTA_RESERVATION` | 409 | A booking already exists for that OTA reservation id |
| `STAY_RESTRICTED` | 422 | Stop-sell, min/max stay or closed-to-arrival/departure (`details.reasons`) |
| `COUPON_*` | 422 | Coupon invalid, expired, exhausted or not applicable |
| `OWN_BOOKING_CHANGED` | 422 | The channel manager reported a change to a website / front-desk booking; staff review it instead of applying it automatically |
| `RATE_LIMITED` | 429 | Too many requests |

## Auth

Registration, sign-in, refresh-token rotation and password management

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/api/v1/auth/register` | public | Register a guest account |
| POST | `/api/v1/auth/login` | public | Sign in (returns an access token and sets the refresh cookie) |
| POST | `/api/v1/auth/refresh` | public | Rotate the refresh token and issue a new access token |
| POST | `/api/v1/auth/logout` | public | End the current session family |
| GET | `/api/v1/auth/me` | signed in | Current user with effective permissions |
| PATCH | `/api/v1/auth/me` | signed in | Update own profile |
| POST | `/api/v1/auth/change-password` | signed in | Change own password (signs out other sessions) |
| POST | `/api/v1/auth/forgot-password` | public | Email a password reset link (always returns 204) |
| POST | `/api/v1/auth/reset-password` | public | Set a new password with a reset token |

## Public content

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/public/site` | public | Published site content (or the draft with a valid X-Preview-Token) and booking settings |
| GET | `/api/v1/public/categories` | public | Room categories shown on the website |
| GET | `/api/v1/public/categories/:slug` | public | One room category |
| GET | `/api/v1/public/promotions` | public | Current offers |
| GET | `/api/v1/public/posts` | public | Published blog posts |
| GET | `/api/v1/public/posts/:slug` | public | One blog post (drafts visible with X-Preview-Token) |
| GET | `/api/v1/public/testimonials` | public | Published testimonials |
| GET | `/api/v1/public/faqs` | public | Published FAQs |
| POST | `/api/v1/public/feedback` | public (optional sign-in) | Submit feedback about a stay |
| POST | `/api/v1/public/enquiries` | public | Contact form |

## Public booking

Unauthenticated website endpoints: availability, quotes, holds and checkout

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/public/availability` | public | Live availability and stay prices per room category |
| GET | `/api/v1/public/categories/:slug/calendar` | public | Per-date availability and price for one room category |
| POST | `/api/v1/public/quote` | public | Price a stay (with optional coupon) |
| POST | `/api/v1/public/holds` | public (optional sign-in) | Hold rooms for checkout (returns a hold token; expires automatically) |
| GET | `/api/v1/public/holds/:id` | public | Hold status (requires X-Hold-Token) |
| DELETE | `/api/v1/public/holds/:id` | public | Release a hold (requires X-Hold-Token) |
| POST | `/api/v1/public/phone-verifications` | public | Send a one-time code to a mobile number on WhatsApp (required for pay-at-hotel bookings) |
| POST | `/api/v1/public/phone-verifications/:id/confirm` | public | Check a one-time code; returns a phone token for checkout and whether pay-at-hotel is available |
| POST | `/api/v1/public/bookings` | public (optional sign-in) | Confirm a reservation from a hold (Idempotency-Key required) — **Idempotency-Key required** |
| POST | `/api/v1/public/bookings/lookup` | public | Find a booking by reference and email or phone |
| GET | `/api/v1/public/bookings/:ref` | public (optional sign-in) | Guest view of a booking (owner or X-Booking-Token) |
| POST | `/api/v1/public/bookings/:ref/upi-payment` | public (optional sign-in) | Submit a UPI transaction reference for staff verification |
| POST | `/api/v1/public/bookings/:ref/reconfirm` | public (optional sign-in) | Guest confirms they are still coming (pay-at-hotel bookings made well ahead) |
| POST | `/api/v1/public/bookings/:ref/cancellation` | public (optional sign-in) | Cancel (or request cancellation of) a booking under the hotel policy |

## FAQ assistant

Deterministic FAQ chatbot for the guest website (no LLM). Questions fall through local NLP → MongoDB text search → fuzzy search; unanswered ones are logged for review.

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/chat/welcome` | public | Greeting and quick-reply questions for the chat widget |
| POST | `/api/v1/chat/ask` | public | Ask the FAQ assistant a question |
| POST | `/api/v1/chat/retrain` | `content:manage` | Reload FAQs and retrain the assistant |
| GET | `/api/v1/chat/missed-queries` | `content:manage` | Questions the assistant could not answer, most asked first |

## My account

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/me/bookings` | signed in | My bookings |
| GET | `/api/v1/me/bookings/:ref` | signed in | One of my bookings |

## Dashboard & analytics

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/dashboard` | `dashboard:view` | Overview: KPIs, room status, arrivals/departures, revenue charts, recent activity |
| GET | `/api/v1/admin/analytics/kpis` | `analytics:read` | Occupancy, ADR, RevPAR, revenue, cancellations and collections for a period |
| GET | `/api/v1/admin/analytics/revenue` | `analytics:read` | Revenue and room nights by day, week, month or year (stay-night basis) |
| GET | `/api/v1/admin/analytics/occupancy` | `analytics:read` | Daily occupancy |
| GET | `/api/v1/admin/analytics/sources` | `analytics:read` | Bookings, room nights and revenue by source and channel (direct vs OTA) |
| GET | `/api/v1/admin/analytics/categories` | `analytics:read` | Room category performance |
| GET | `/api/v1/admin/analytics/collections` | `analytics:read` | Bank vs cash and advance vs remaining collections over time |

## Bookings

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/bookings` | `bookings:read` | Search bookings (server-side filters, pagination, totals) |
| GET | `/api/v1/admin/bookings/export` | `bookings:export` | Export filtered bookings as CSV or Excel |
| GET | `/api/v1/admin/bookings/availability` | `bookings:create` or `bookings:update` | Staff availability search (all categories, all channels) |
| POST | `/api/v1/admin/bookings/quote` | `bookings:create` or `bookings:update` | Price a prospective booking |
| POST | `/api/v1/admin/bookings` | `bookings:create` | Create a booking manually (walk-in, phone, or an OTA booking received elsewhere) — **Idempotency-Key required** |
| GET | `/api/v1/admin/bookings/:id` | `bookings:read` | Booking detail with payments and audit timeline |
| GET | `/api/v1/admin/bookings/:id/invoice` | `bookings:read` | Invoice data for printing |
| PATCH | `/api/v1/admin/bookings/:id/guest` | `bookings:update` | Update guest details, special requests or preferred payment method |
| POST | `/api/v1/admin/bookings/:id/dates` | `bookings:update` | Change check-in / check-out dates |
| POST | `/api/v1/admin/bookings/:id/rooms` | `bookings:update` | Add a room to the booking |
| DELETE | `/api/v1/admin/bookings/:id/rooms/:lineId` | `bookings:update` | Remove a room from the booking |
| POST | `/api/v1/admin/bookings/:id/rooms/:lineId/assign` | `bookings:update` | Assign, move or un-assign the physical room of a line |
| PATCH | `/api/v1/admin/bookings/:id/rooms/:lineId/occupancy` | `bookings:update` | Change adults/children of a room line |
| PATCH | `/api/v1/admin/bookings/:id/pricing` | `bookings:update` | Override nightly rates, set a manual discount or OTA commission |
| POST | `/api/v1/admin/bookings/:id/status` | `bookings:status` | Confirm, check in, check out or mark no-show |
| POST | `/api/v1/admin/bookings/:id/hold-for-arrival` | `bookings:status` | Keep (or stop keeping) an unpaid website booking for a late arrival: no automatic release |
| POST | `/api/v1/admin/bookings/:id/cancel` | `bookings:cancel` | Cancel the booking (policy fee by default; override with fee or feePercent) |
| POST | `/api/v1/admin/bookings/:id/cancellation-request/decision` | `bookings:cancel` | Approve or reject a guest cancellation request |
| POST | `/api/v1/admin/bookings/:id/remarks` | `bookings:update` | Add an internal remark |
| GET | `/api/v1/admin/bookings/:id/payments` | `payments:read` | Payment ledger of a booking |
| POST | `/api/v1/admin/bookings/:id/payments` | `payments:record` | Record a payment received (cash, UPI or bank transfer) — **Idempotency-Key required** |
| POST | `/api/v1/admin/bookings/:id/refunds` | `payments:refund` | Record a refund paid back to the guest — **Idempotency-Key required** |

## Payments

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/payments` | `payments:read` | Search payment transactions with bank/cash totals |
| POST | `/api/v1/admin/payments/:id/verify` | `payments:verify` | Verify a guest-submitted UPI payment against the bank statement |
| POST | `/api/v1/admin/payments/:id/reject` | `payments:verify` | Reject a guest-submitted payment that was not received |
| POST | `/api/v1/admin/payments/:id/void` | `payments:refund` | Void a wrongly recorded transaction (it stays in the ledger as VOIDED) |

## Rooms

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/rooms/categories` | `rooms:read` | List room categories with room counts |
| POST | `/api/v1/admin/rooms/categories` | `rooms:manage` | Create a room category |
| GET | `/api/v1/admin/rooms/categories/:id` | `rooms:read` | Get a room category |
| PATCH | `/api/v1/admin/rooms/categories/:id` | `rooms:manage` | Update a room category (content, occupancy, prices, photos) |
| DELETE | `/api/v1/admin/rooms/categories/:id` | `rooms:manage` | Delete an unused room category |
| GET | `/api/v1/admin/rooms` | `rooms:read` | List rooms |
| POST | `/api/v1/admin/rooms` | `rooms:manage` | Add a room |
| PATCH | `/api/v1/admin/rooms/:id` | `rooms:manage` | Update room number, floor or notes |
| PATCH | `/api/v1/admin/rooms/:id/housekeeping` | `rooms:manage` or `bookings:status` | Set housekeeping status |
| POST | `/api/v1/admin/rooms/:id/inventory` | `rooms:manage` | Activate/deactivate a room or move it to another category |
| DELETE | `/api/v1/admin/rooms/:id` | `rooms:manage` | Delete a room that was never used |
| GET | `/api/v1/admin/rooms/blocks` | `rooms:read` | List maintenance / owner-use blocks |
| POST | `/api/v1/admin/rooms/blocks` | `rooms:manage` | Block a room for maintenance or personal use |
| POST | `/api/v1/admin/rooms/blocks/:id/release` | `rooms:manage` | End a block today (or remove it if it has not started) |
| GET | `/api/v1/admin/rooms/board` | `rooms:read` | Front-desk room board for a date |

## Inventory

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/inventory/grid` | `inventory:read` or `pricing:read` | Category × date availability, restrictions and resolved rates |
| PUT | `/api/v1/admin/inventory/restrictions` | `inventory:manage` | Set stop-sell, closed-to-arrival/departure and min/max stay for a date range |
| GET | `/api/v1/admin/inventory/reconcile` | `inventory:manage` | Compare stored inventory counters with bookings, holds, blocks and rooms (read-only) |
| POST | `/api/v1/admin/inventory/reconcile/repair` | `inventory:manage` | Rewrite drifted inventory counters from bookings, holds, blocks and rooms |
| GET | `/api/v1/admin/inventory/categories-summary` | staff | Lightweight category list for filters |

## Pricing

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/pricing/rules` | `pricing:read` | List rate rules |
| POST | `/api/v1/admin/pricing/rules` | `pricing:manage` | Create a rate rule (seasonal, date override, occupancy, lead time, length of stay) |
| PUT | `/api/v1/admin/pricing/rules/:id` | `pricing:manage` | Replace a rate rule (full rule body) |
| DELETE | `/api/v1/admin/pricing/rules/:id` | `pricing:manage` | Delete a rate rule |
| PUT | `/api/v1/admin/pricing/categories/:id/prices` | `pricing:manage` | Set a category’s weekday, weekend and extra-guest prices |
| GET | `/api/v1/admin/pricing/promotions` | `promotions:manage` | List promotions |
| POST | `/api/v1/admin/pricing/promotions` | `promotions:manage` | Create a promotion (auto-applied offer) |
| PATCH | `/api/v1/admin/pricing/promotions/:id` | `promotions:manage` | Update a promotion |
| DELETE | `/api/v1/admin/pricing/promotions/:id` | `promotions:manage` | Delete a promotion |
| GET | `/api/v1/admin/pricing/coupons` | `promotions:manage` | List coupons |
| POST | `/api/v1/admin/pricing/coupons` | `promotions:manage` | Create a coupon |
| PATCH | `/api/v1/admin/pricing/coupons/:id` | `promotions:manage` | Update a coupon |
| DELETE | `/api/v1/admin/pricing/coupons/:id` | `promotions:manage` | Delete an unused coupon (deactivate used ones instead) |

## Finance

Booking register (Excel replacement), monthly financial summary and exports

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/finance/register` | `finance:read` | Booking register for a month or date range (by check-in date) |
| GET | `/api/v1/admin/finance/register/export` | `finance:export` | Download the register as Excel (with monthly summary sheet) or CSV |
| GET | `/api/v1/admin/finance/summary` | `finance:read` | Monthly financial summary (RNS, bank, room revenue, total revenue, cash) under the configured rules |
| GET | `/api/v1/admin/finance/summary/export` | `finance:export` | Download the monthly summary as Excel |

## Finance

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/api/v1/admin/imports/legacy-register/preview` | `finance:import` | Dry-run an Excel register import: detected columns, parsed rows, issues and duplicates |
| POST | `/api/v1/admin/imports/legacy-register/commit` | `finance:import` | Import valid, non-duplicate rows (completed stays as history; current/future stays through the booking engine) |

## Website content

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/content/site` | `content:manage` | Site content: draft, published version and change flag |
| PUT | `/api/v1/admin/content/site/draft` | `content:manage` | Save the draft site content (not visible until published) |
| POST | `/api/v1/admin/content/site/publish` | `content:manage` | Publish the draft to the website |
| POST | `/api/v1/admin/content/site/discard` | `content:manage` | Discard draft changes (revert to the published version) |
| POST | `/api/v1/admin/content/preview-token` | `content:manage` | Short-lived token that lets the website render draft content |
| GET | `/api/v1/admin/content/posts` | `content:manage` | List blog posts |
| GET | `/api/v1/admin/content/posts/:id` | `content:manage` | Get a blog post |
| POST | `/api/v1/admin/content/posts` | `content:manage` | Create a blog post |
| PATCH | `/api/v1/admin/content/posts/:id` | `content:manage` | Update a blog post |
| DELETE | `/api/v1/admin/content/posts/:id` | `content:manage` | Delete a blog post |
| GET | `/api/v1/admin/content/testimonials` | `content:manage` | List testimonials |
| POST | `/api/v1/admin/content/testimonials` | `content:manage` | Add a testimonial |
| PATCH | `/api/v1/admin/content/testimonials/:id` | `content:manage` | Update a testimonial |
| DELETE | `/api/v1/admin/content/testimonials/:id` | `content:manage` | Delete a testimonial |
| GET | `/api/v1/admin/content/faqs` | `content:manage` | List FAQs |
| POST | `/api/v1/admin/content/faqs` | `content:manage` | Add an FAQ |
| PATCH | `/api/v1/admin/content/faqs/:id` | `content:manage` | Update an FAQ |
| DELETE | `/api/v1/admin/content/faqs/:id` | `content:manage` | Delete an FAQ |
| POST | `/api/v1/admin/content/reorder` | `content:manage` | Reorder testimonials or FAQs |
| GET | `/api/v1/admin/content/feedback` | `content:manage` | Guest feedback inbox |
| PATCH | `/api/v1/admin/content/feedback/:id` | `content:manage` | Update feedback status |
| POST | `/api/v1/admin/content/feedback/:id/publish` | `content:manage` | Publish feedback as a testimonial |
| GET | `/api/v1/admin/content/enquiries` | `content:manage` | Contact form enquiries |
| PATCH | `/api/v1/admin/content/enquiries/:id` | `content:manage` | Update enquiry status or notes |

## Media

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/media` | `content:manage` or `rooms:manage` | Media library |
| POST | `/api/v1/admin/media` | `content:manage` or `rooms:manage` | Upload an image (multipart field "file"); it is validated, re-encoded to WebP and stripped of metadata |
| PATCH | `/api/v1/admin/media/:id` | `content:manage` or `rooms:manage` | Update alt text |
| DELETE | `/api/v1/admin/media/:id` | `content:manage` or `rooms:manage` | Delete an unused image |

## Channels

Channel-manager connection (Stayflexi): two-way sync of bookings and availability, mappings, logs. OTAs are reached through the channel manager.

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/channels/adapters` | `channels:read` | Supported channel managers |
| GET | `/api/v1/admin/channels` | `channels:read` | Connections with health and 30-day stats |
| POST | `/api/v1/admin/channels` | `channels:manage` | Connect a channel manager (starts as DRAFT). A webhook secret is generated and returned once. |
| PUT | `/api/v1/admin/channels/booking-engine` | `channels:manage` | Choose how guests book on the website: this system’s checkout, or the embedded Stayflexi booking engine |
| GET | `/api/v1/admin/channels/pushes` | `channels:read` | Website / front-desk bookings shared with the channel manager (latest state per booking) |
| POST | `/api/v1/admin/channels/pushes/:id/retry` | `channels:manage` | Send a booking to the channel manager again now (e.g. after fixing a mapping) |
| GET | `/api/v1/admin/channels/logs` | `channels:read` | Synchronisation log |
| GET | `/api/v1/admin/channels/events` | `channels:read` | Inbound reservation events (inbox) |
| GET | `/api/v1/admin/channels/events/:id` | `channels:read` | One inbound event with its normalised payload |
| POST | `/api/v1/admin/channels/events/:id/retry` | `channels:manage` | Re-process a failed inbound event (e.g. after fixing a mapping or freeing a room) |
| GET | `/api/v1/admin/channels/:id` | `channels:read` | Connection detail |
| PATCH | `/api/v1/admin/channels/:id` | `channels:manage` | Update name, property code, sync settings or credentials (credentials are encrypted at rest and never returned) |
| PUT | `/api/v1/admin/channels/:id/mappings` | `channels:manage` | Replace room-type / rate-plan mappings |
| POST | `/api/v1/admin/channels/:id/status` | `channels:manage` | Activate, pause or return a connection to draft (needs at least one room mapping to activate) |
| POST | `/api/v1/admin/channels/:id/test` | `channels:manage` | Test the connection |
| POST | `/api/v1/admin/channels/:id/sync` | `channels:manage` | Push availability (and rates / restrictions when enabled) now |
| POST | `/api/v1/admin/channels/:id/share-upcoming` | `channels:manage` | Share all current and upcoming website / front-desk bookings not yet sent (first sync after connecting) |
| POST | `/api/v1/admin/channels/:id/rotate-secret` | `channels:manage` | Generate a new inbound webhook secret (returned once) |
| GET | `/api/v1/admin/channels/:id/reconcile` | `channels:read` | Reconciliation report: failed events, pending ARI, recent bookings, last sync attempts |
| DELETE | `/api/v1/admin/channels/:id` | `channels:manage` | Delete a connection without bookings |

## Webhooks

Inbound channel webhooks (raw body, verified by the connection’s adapter)

| Method | Path | Access | Summary |
|---|---|---|---|
| POST | `/api/v1/webhooks/channels/:connectionId` | public | Receive reservation events for a channel connection |

## Users & roles

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/users` | `users:manage` | List users |
| POST | `/api/v1/admin/users` | `users:manage` | Create a user (staff or guest) |
| PATCH | `/api/v1/admin/users/:id` | `users:manage` | Update a user (name, phone, roles, status) |
| POST | `/api/v1/admin/users/:id/reset-password` | `users:manage` | Set a new password for a user (signs them out everywhere) |
| GET | `/api/v1/admin/roles` | `roles:manage` or `users:manage` | List roles with user counts |
| GET | `/api/v1/admin/permissions` | staff | Permission catalogue |
| POST | `/api/v1/admin/roles` | `roles:manage` | Create a staff role |
| PATCH | `/api/v1/admin/roles/:id` | `roles:manage` | Update a role |
| DELETE | `/api/v1/admin/roles/:id` | `roles:manage` | Delete an unused custom role |

## Settings

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/settings` | staff | Effective hotel settings |
| PUT | `/api/v1/admin/settings/hotel` | `settings:manage` | Update hotel settings |
| PUT | `/api/v1/admin/settings/booking` | `settings:manage` | Update booking settings |
| PUT | `/api/v1/admin/settings/cancellation` | `settings:manage` | Update cancellation settings |
| PUT | `/api/v1/admin/settings/payments` | `settings:manage` | Update payments settings |
| PUT | `/api/v1/admin/settings/finance` | `settings:manage` | Update finance settings |
| PUT | `/api/v1/admin/settings/tax` | `settings:manage` | Update tax settings |
| PUT | `/api/v1/admin/settings/notifications` | `settings:manage` | Update notifications settings |
| PUT | `/api/v1/admin/settings/guarantee` | `settings:manage` | Update guarantee settings |
| PUT | `/api/v1/admin/settings/channels` | `settings:manage` | Update channels settings |

## Audit

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/audit-logs` | `audit:read` | Search the audit trail |
| GET | `/api/v1/admin/audit-logs/bookings/:id` | `bookings:read` | Timeline of one booking |

## Notifications

| Method | Path | Access | Summary |
|---|---|---|---|
| GET | `/api/v1/admin/notifications` | `notifications:read` | Notification outbox (all channels) |
| GET | `/api/v1/admin/notifications/inbox` | staff | Staff in-app notifications (latest 30) with unread count |
| POST | `/api/v1/admin/notifications/inbox/read-all` | staff | Mark all staff in-app notifications as read |
| POST | `/api/v1/admin/notifications/:id/retry` | `notifications:read` | Retry a failed or skipped notification |

_185 endpoints._
