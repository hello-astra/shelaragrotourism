# 8. Development Milestones

| # | Milestone | Scope | Exit criteria |
|---|---|---|---|
| M0 | Foundations | Monorepo, shared package, config, logging, error model, route registry + OpenAPI, Mongo transaction runner, Redis/BullMQ abstraction, Socket.IO gateway, CI scripts | `npm run typecheck` and `npm test` green; `/health`, `/ready`, `/api/docs` served |
| M1 | Identity & RBAC | Register/login, refresh rotation with reuse detection, logout, password reset, roles & permissions, users admin | Auth integration tests; permission enforcement tests |
| M2 | Rooms & inventory | Categories, rooms, photos, blocks, inventory materialisation, restrictions, room board | Block/unblock and room activation keep counters consistent |
| M3 | Pricing & availability | Base/weekend prices, rate rules, channel markups, extra-guest charges, promotions, coupons, quote engine, availability search | Pricing unit tests; availability matches inventory |
| M4 | Booking engine | Holds, create (web/admin), modify dates/rooms/allocation, status transitions, cancellation policy, idempotency, audit | Concurrency, idempotency, modification and cancellation tests |
| M5 | Payments & finance | Payment ledger, verification, voids, refunds, booking register, monthly summary, Excel/CSV export, legacy Excel import | Finance tests reproduce Excel identities |
| M6 | Admin dashboard | Overview, bookings, booking detail, manual booking, payments, register, reports, rooms, inventory, pricing, promotions, users/roles, settings, audit | All screens wired to live APIs; no placeholder actions |
| M7 | Guest website | Home, rooms, room detail, search/filter, checkout with hold, confirmation, UPI submission, booking lookup, account history, cancellation request | End-to-end booking lifecycle in the browser |
| M8 | Content management | Site settings, banners, gallery, blog, testimonials, FAQs, feedback, enquiries, SEO, draft preview/publish | Website renders only published content; preview shows drafts |
| M9 | Notifications & analytics | Outbox + email (SMTP) / WhatsApp (Cloud API) providers, staff in-app alerts, reminders; analytics module | Notification status visible; analytics tests |
| M10 | Channel management | Adapter framework, connections, mappings, ARI push queue, inbound webhook inbox, reconciliation, sync logs, channel dashboard; generic signed-webhook adapter; partner adapters gated on access | Inbound OTA reservation and website booking draw from the same inventory (tested) |
| M11 | Hardening | Load tests on booking contention, backup/restore drill, security review, error monitoring, deployment manifests | Runbook in `09-operations.md` |
| M12 | Stayflexi channel manager | Two-way sync with Stayflexi: availability and website / front-desk bookings out (no payment data), OTA bookings in, echo detection; optional embedded Stayflexi booking engine; direct OTA adapters removed | A website booking closes the room in Stayflexi and an OTA booking closes it on the website (tested against a recorded endpoint); live once Stayflexi issues API access |

## Status (November 2026)

| # | Status | Evidence |
|---|---|---|
| M0 Foundations | ✅ Done | Route registry → Express + OpenAPI (170 operations at `/api/docs`); transaction runner with retries; BullMQ/inline queues; Socket.IO gateway; production bundle boots against MongoDB + Redis |
| M1 Identity & RBAC | ✅ Done | Tests: refresh rotation, reuse detection, password change invalidation, permission enforcement, custom roles |
| M2 Rooms & inventory | ✅ Done | Blocks, room activation and category moves keep counters consistent (reconciliation = 0) |
| M3 Pricing & availability | ✅ Done | Tests: weekend/seasonal/override/LOS/occupancy/channel markup, extra guests, GST slabs, promotions vs coupons, atomic coupon limits |
| M4 Booking engine | ✅ Done | Tests: 12-way and overlapping races, holds vs staff bookings, concurrent room moves, idempotent checkout, modifications, cancellations, no-show, early check-out. Live stack: 40 concurrent requests for a 2-room category → exactly 2 bookings, 38 `ROOM_NOT_AVAILABLE`, p95 ≈ 1.1 s |
| M5 Payments & finance | ✅ Done | Tests: bank advance/final vs cash, voids, refunds, duplicate UTR, guest UPI verification, register = Excel identities, summary under each convention, OTA commission treatment, legacy Excel import |
| M6 Admin dashboard | ✅ Done | All 21 modules wired to the live API, with permission-guarded routes and accessible forms/dialogs. Verified by typecheck, production build, visual QA (desktop and phone, zero console errors) and 10 Playwright E2E tests of the write flows (`npm run test:e2e`) |
| M7 Guest website | ✅ Done | Every route wired to the live API. Verified by typecheck, production build, visual QA (13 pages × desktop/phone) and 6 Playwright E2E tests (checkout with coupon and UPI, account history, lookup, cancellation request, forms, content) |
| M8 Content management | ✅ Done | Draft/publish/preview, posts, testimonials, FAQs, feedback, enquiries, media (re-encoded uploads) |
| M9 Notifications & analytics | ✅ Done | Outbox with SMTP and WhatsApp Cloud API providers (skipped until configured), staff in-app inbox, reminders; occupancy/ADR/RevPAR/source/category/collections analytics |
| M10 Channel management | ✅ Done (Generic API) | Tests: signed webhooks, duplicate delivery, modifications, stale versions, cancellations, overbooking alert + retry, ARI push to a live endpoint, partner gating |
| M11 Hardening | 🟡 Partly | Contention test script (`load:contention`), lifecycle demo (`demo:lifecycle`), runbook and backup plan written. Still to do: load test at production scale, external security review, error-tracker wiring, building/running the Docker images (not possible in this environment) |
| M12 Stayflexi channel manager | ✅ Built · ⏳ Stayflexi API access | Tests cover the full two-way flow against a fake endpoint; going live needs Stayflexi's API endpoint and key (see [06-ota-integration.md](06-ota-integration.md#68-connecting-stayflexi-checklist)) |
