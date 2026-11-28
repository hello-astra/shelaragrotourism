# Hotel Management System

A production-oriented hotel platform that replaces an Excel booking register and works alongside the hotel's channel manager (**Stayflexi**). It has three parts:

* **Reservation & inventory engine.** One transactional booking engine serves the website, front desk and OTA bookings relayed by Stayflexi, so the same room can never be sold twice.
* **Admin dashboard.** Bookings, front desk, payments (cash, UPI and bank kept separate), the Excel-style register, monthly financial summaries, analytics, rooms, pricing, promotions, the channel manager connection, website content, users and roles, audit, notifications and settings.
* **Guest website.** A premium booking site: live availability, room details, checkout with a timed room hold, UPI payment references, booking lookup, cancellation requests, plus blog, offers, FAQ, contact and feedback pages, and an FAQ chat assistant (deterministic, no LLM) that logs the questions it can't answer.

| | |
|---|---|
| Stack | TypeScript everywhere · Node 20+/Express 5 · MongoDB (replica set, transactions) + Mongoose · Redis + BullMQ · Socket.IO · zod · React 19 + Vite + Tailwind CSS 4 · TanStack Query + Zustand |
| Docs | [docs/](docs/README.md): architecture, data model, API, booking engine, finance rules, channel manager (Stayflexi) integration, front-end, milestones, operations |
| API docs | `http://localhost:4000/api/docs` (OpenAPI 3.1 generated from the route registry) |

## Quick start

Prerequisites: Node.js ≥ 20.19 (with npm 10+), MongoDB 7/8 (`mongod` installed locally, or Docker), and optionally Redis 6.2+.

Run everything from the repository root:

```bash
npm install                                     # installs every workspace (apps/*, packages/*, e2e)
cp apps/server/.env.example apps/server/.env    # set JWT_ACCESS_SECRET and ENCRYPTION_KEY (see comments)
npm run db:start                                # single-node MongoDB replica set on 127.0.0.1:27018 (transactions need one)
npm run seed:reset                              # drops the dev database; demo data for Shelar Agro Tourism: 6 rooms, ~110 bookings, payments, content
npm run dev                                     # API :4000 · admin :5173 · website :5174
```

After the first time, `npm run dev` is all you need: it starts the local MongoDB replica set if it isn't running, then the API, admin and website together, with prefixed logs. Ctrl+C stops all three apps; `npm run db:stop` stops MongoDB.

Without a local `mongod`: `docker compose up -d mongo redis` and use `MONGODB_URI=mongodb://localhost:27017/hms?directConnection=true` (`npm run dev` then skips the local replica set).
Without Redis: leave `REDIS_URL` empty. Jobs then run in-process (fine for a single instance).

### Demo accounts (from the seed)

| App | Account | Password | Role |
|---|---|---|---|
| Admin `:5173` | admin@hotel.local | ChangeMe!2026 | Administrator (all permissions) |
| Admin `:5173` | frontdesk@hotel.local | FrontDesk!2026 | Receptionist (custom role) |
| Admin `:5173` | accounts@hotel.local | Accounts!2026 | Accountant (custom role) |
| Website `:5174` | guest@example.com | Guest!2026 | Guest with a past stay and an upcoming booking |

Seed photos are Unsplash placeholders; replace them with the hotel's own photography in Admin → Rooms / Website. The seeded UPI ID `shelaragrotourism@example` is deliberately non-routable; set the real one in Admin → Settings → Payments.

## Scripts

All commands run from the repository root (npm workspaces).

| Command | What it does |
|---|---|
| `npm run dev` | Local MongoDB (if not running) + API + admin + website in watch mode |
| `npm run dev:server` / `dev:admin` / `dev:web` | Just one app |
| `npm run db:start` / `npm run db:stop` | Start / stop the local replica set |
| `npm run seed:reset` | Drop and seed the development database (same as `npm run seed -- --reset`, which Windows PowerShell mangles: it strips the bare `--`) |
| `npm run seed:chatbot` | Add the sample FAQs with FAQ assistant training data (utterances, keywords, quick replies) to an existing database, no reset; `-- --reset-missed` also clears the missed-question log |
| `npm test` | Server integration tests (in-memory MongoDB replica set) + shared unit tests |
| `npm run test:e2e` | Browser end-to-end tests: starts an isolated, freshly seeded stack (API :4100, admin :5273, website :5274) and drives both apps in Edge/Chromium. Needs `npm run db:start` |
| `npm run typecheck` / `npm run build` | Typecheck / build every workspace |
| `npm run demo:lifecycle` | Walks a booking through its whole lifecycle against the running API and prints each step |
| `npm run load:contention -- 40` | Fires N simultaneous bookings at a category's last rooms on the running API; checks exactly `rooms` succeed, then cleans up |
| `npm run docs:api` | Regenerates [docs/03-api.md](docs/03-api.md) from the route registry |
| `npm run worker` | Dedicated background worker (production: set `RUN_WORKERS_IN_API=false` on the API) |
| `docker compose --profile app up -d --build` | Full single-host stack (see [docs/09-operations.md](docs/09-operations.md)) |

## Repository layout

```
apps/server     Express API, workers, seed, tests (modules: auth, users, rooms, inventory, pricing,
                bookings, payments, finance, analytics, content, chatbot, channels, notifications, audit, settings)
apps/admin      Admin dashboard (React)
apps/web        Guest website (React)
packages/shared Enums, permission catalogue, date-only and money helpers, API DTO types
e2e/            Playwright browser tests for both apps (isolated, freshly seeded stack)
docs/           Design and operations documentation
deploy/         nginx + SPA Dockerfile + production env template
scripts/        Local MongoDB replica-set helper
```

## How the hard parts are handled

* **No double booking.** Inventory is a per-category, per-night ledger, consumed with conditional atomic updates inside MongoDB transactions (`booked + held + blocked ≤ totalRooms`). Physical rooms are allocated in a ledger whose unique `(roomId, date)` index makes a double allocation impossible at the database level. Write conflicts and allocation races are retried with back-off. See [docs/04-booking-engine.md](docs/04-booking-engine.md).
* **Holds & idempotency.** Checkout holds expire automatically. `Idempotency-Key` handling plus unique keys on bookings, payments and OTA events make retries and webhook redeliveries harmless.
* **Money.** Integer paise throughout. Revenue comes from bookings and collections come from payment transactions, so nothing is recognised twice. Bank (UPI/transfer) and cash ("Balance with Kaka") are separate ledgers. The period and collections conventions are configurable and documented in [docs/05-financials.md](docs/05-financials.md).
* **Excel migration.** The booking register reproduces the original columns, and the importer reads the existing workbook (preview → commit, duplicate-safe). Completed stays are imported as history; current and future stays go through the booking engine.
* **OTAs through Stayflexi.** OTAs only grant API access to channel managers, so this system connects to Stayflexi, never to an OTA directly. Two-way sync: website and front-desk bookings (booking details only, never payment data) and free rooms per night go to Stayflexi; OTA bookings come back through an idempotent webhook inbox with overbooking alerts and retry. Echoes of our own bookings are recognised, not double-booked. The website can instead embed Stayflexi's booking engine. See [docs/06-ota-integration.md](docs/06-ota-integration.md).

## Tests

`npm test` runs 91 server integration tests against a real (in-memory) MongoDB replica set, plus 8 shared unit tests. They cover:

* concurrent booking races: overselling, overlapping stays, holds vs staff bookings, simultaneous room moves;
* website checkout, idempotent replay and key reuse, hold expiry, restrictions;
* modifications, cancellations, no-shows and early check-out;
* the payment ledger: advance/final/cash, voids, refunds, duplicate UTRs, guest UPI verification;
* register and monthly summary under each finance convention, and OTA commission treatment;
* pricing rules, promotions, coupons (including atomic usage limits) and tax slabs;
* authentication (refresh rotation and reuse detection) and RBAC;
* channel manager sync: signed / token webhooks, duplicate delivery, modifications, stale versions, cancellations, overbooking alerts, availability push, website / front-desk bookings shared without payment data (new, changed, cancelled), echo detection, retries, the website booking-engine mode;
* the legacy Excel import;
* the FAQ assistant: each matching layer, unrelated questions falling through, missed-question logging, retraining, and FAQs from before the assistant existed.

Most tests also assert that inventory counters reconcile exactly with bookings afterwards.

`npm run test:e2e` runs 17 Playwright browser tests against a real API and a freshly seeded database ([e2e/](e2e)):

* **Admin:**
  * the new-booking wizard, then on the booking: payments, a date change, remarks and cancellation;
  * check-in and check-out;
  * guest UPI verification;
  * the cash-holder setting relabelling the register, plus Excel/CSV export;
  * reports and analytics;
  * a coupon that the website then accepts;
  * room blocks;
  * publishing website content and seeing it on the guest site;
  * Stayflexi connection activation and testing, and connecting another channel manager with its one-time webhook secret;
  * a custom role that only sees and reaches what it is granted.
* **Website:**
  * search → hold → checkout with a coupon → confirmation → UPI reference;
  * account history and session restore;
  * booking lookup and a wrong-contact rejection;
  * a cancellation request;
  * the contact and feedback forms;
  * blog, FAQ and offers;
  * the FAQ chat assistant: quick replies, a rephrased question, a typo and the fallback.

For faster iteration on specs, start that stack yourself and run with `E2E_REUSE=1`.

## Known limitations / next steps

* **Stayflexi API specification.** Stayflexi issues its API (Flex API) to customers through their account manager; it is not public. The Stayflexi adapter speaks this system's documented contract until then, and only its three wire functions change once the specification is in hand ([docs/06-ota-integration.md](docs/06-ota-integration.md#66-the-contract)). Until the connection is active, record OTA bookings manually; they share the same inventory.
* **Payments are recorded, not collected.** This version has no gateway: guests pay cash or UPI, submit the UTR, and staff verify it.
* **Email and WhatsApp delivery.** These need `SMTP_*` / `WHATSAPP_*` configuration (and approved WhatsApp templates). Until then, messages are stored in the outbox as `SKIPPED` and staff alerts appear in-app.
* **Docker.** The images and compose file are written but have not been built here.
* **Front-end tests.** Both apps have browser E2E coverage of their main write flows, but no component-level unit tests.
* **Live updates.** The website refreshes availability on focus and every 60 seconds; the admin dashboard uses websockets.
* **Uploads and error tracking.** Uploads are stored on local disk; an S3-compatible store is a documented swap. An error tracker (e.g. Sentry) is not wired in.
