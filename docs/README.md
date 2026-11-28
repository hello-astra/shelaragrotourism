# Documentation

| # | Document | What it covers |
|---|---|---|
| 1 | [System architecture](01-architecture.md) | Components, request pipeline, cross-cutting concerns, deployment topology |
| 2 | [Data model](02-data-model.md) | Entity relationships, every collection, indexes and invariants |
| 3 | [API reference](03-api.md) | All endpoints with access rules (generated from the route registry; interactive version at `/api/docs`) |
| 4 | [Booking engine](04-booking-engine.md) | Lifecycle & state machine, two-level inventory ledger, holds, concurrency, idempotency, modifications, cancellation policy, audit |
| 5 | [Payments & finance](05-financials.md) | Payment ledger, booking figures, Excel column mapping, monthly summary, configurable rules, analytics definitions |
| 6 | [Channel manager integration](06-ota-integration.md) | Two-way sync with Stayflexi (bookings and availability out, OTA bookings in, no payment data), website booking-engine modes, the contract, why OTAs are not connected directly |
| 7 | [Front-end](07-frontend.md) | Route structure and design systems of the guest website and the admin dashboard |
| 8 | [Milestones](08-milestones.md) | Delivery plan and status |
| 9 | [Operations](09-operations.md) | Configuration, deployment, backups, monitoring, security checklist, runbook |
