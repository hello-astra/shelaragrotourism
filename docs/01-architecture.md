# 1. System Architecture

## 1.1 Goals and constraints

| Goal | Consequence for the design |
|---|---|
| Replace the Excel booking register without losing its concepts | Booking register + monthly summary are first-class reports; cash ("Balance with Kaka") and bank collections are separate ledgers built from payment transactions. |
| Never double-sell a room, whatever the channel | All availability decisions happen on the server, inside MongoDB transactions, against a per-category/per-night inventory ledger guarded by conditional updates and unique indexes. |
| Website, admin and OTA bookings share one inventory | One booking engine service is the only code path that consumes or releases inventory. Website, admin and channel-manager (Stayflexi) bookings all call it. |
| Grow from one hotel's Excel sheet to many OTA connections | Modular monolith with queue-backed background work; stateless API nodes; Redis for queues, rate limits and Socket.IO fan-out. |
| OTAs through the channel manager | OTAs only grant API access to channel managers, so the system connects to Stayflexi (two-way: bookings and availability out, OTA bookings in) and never to an OTA directly. Payment data is never shared. |

## 1.2 Component view

```mermaid
flowchart LR
  subgraph Clients
    WEB["Guest website<br/>apps/web (React + Vite)"]
    ADMIN["Admin dashboard<br/>apps/admin (React + Vite)"]
    OTA["OTA / channel systems"]
  end

  subgraph API["API nodes (apps/server, stateless, N replicas)"]
    HTTP["Express /api/v1<br/>route registry → auth → RBAC → validation → idempotency"]
    MODS["Domain modules<br/>auth · rooms · inventory · pricing · bookings · payments · finance · analytics · content · channels · notifications · audit"]
    WS["Socket.IO gateway"]
  end

  subgraph Workers["Worker processes (apps/server/src/worker.ts)"]
    Q1["notifications"]
    Q2["channel-outbound (ARI push)"]
    Q3["channel-inbound (reservations)"]
    Q4["maintenance (hold expiry, pending expiry, reminders, inventory horizon)"]
  end

  MDB[("MongoDB replica set<br/>transactions")]
  RDS[("Redis<br/>BullMQ · rate limits · Socket.IO adapter")]
  FS[("Object storage<br/>local disk → S3-compatible")]

  WEB -- HTTPS/JSON --> HTTP
  ADMIN -- HTTPS/JSON --> HTTP
  ADMIN <-- websocket --> WS
  OTA -- webhooks --> HTTP
  HTTP --> MODS --> MDB
  MODS -- enqueue --> RDS
  RDS --> Workers --> MDB
  Q2 -- adapter calls --> OTA
  WS <--> RDS
  MODS --> FS
```

* **Modular monolith.** One deployable server codebase organised as domain modules (`apps/server/src/modules/*`). Each module owns its models, service layer and route definitions. Cross-module calls go through service functions, never through another module's models directly (the booking engine is the only writer of inventory).
* **Two process types from the same codebase.** `index.ts` serves HTTP + websockets; `worker.ts` runs BullMQ workers and repeatable jobs. In development, the API process can run the workers in-process (`RUN_WORKERS_IN_API=true`).
* **Two separate front-end applications.** The guest website and the admin dashboard are independent Vite apps with their own design systems, bundles and deployment targets (e.g. `www.` and `admin.` sub-domains), sharing only `@hms/shared` (enums, permissions, date/money helpers, DTO types).

## 1.3 Repository layout

```
apps/
  server/            Express + TypeScript API, workers, tests
    src/
      config/        zod-validated environment
      core/          logger, errors, route registry, OpenAPI builder, crypto, dates
      db/            Mongo connection + transaction runner, Redis
      middleware/    auth, rate limit, idempotency, sanitisation, uploads, errors
      jobs/          queue abstraction (BullMQ | inline), job registry
      realtime/      Socket.IO gateway + domain event bus
      modules/       one folder per domain module
      cli/           one-off commands (create-admin)
    test/            Vitest unit + integration tests (in-memory replica set)
  admin/             Admin dashboard SPA
  web/               Guest website SPA
packages/
  shared/            Enums, permission catalogue, date-only + money helpers, DTO types
docs/                This documentation
scripts/             Developer tooling (local replica set)
```

## 1.4 Request pipeline

Every HTTP endpoint is declared once in a route table (`defineRoute`) with its method, path, auth mode, required permission, zod schemas, idempotency mode and rate-limit class. The router builder turns that table into Express handlers **and** the OpenAPI document, so documentation cannot drift from the implementation.

```
request
 → request id + structured logger (pino-http)
 → helmet, CORS allow-list, compression, cookie parser, body size limits
 → mongo-operator sanitiser (strips `$`/`.` keys)
 → rate limiter (Redis store in production)
 → authenticate (Bearer access token) → load actor + permissions
 → authorise (permission check; ownership checks happen in services)
 → validate params/query/body with zod (unknown keys rejected)
 → idempotency guard (Idempotency-Key header, replay or reject)
 → handler → service → transaction runner
 → JSON response | centralised error handler ({ error: { code, message, details, requestId } })
```

## 1.5 Cross-cutting concerns

| Concern | Approach |
|---|---|
| Authentication | Short-lived JWT access token (15 min) held in memory by the SPA; opaque refresh token in an `httpOnly`, `SameSite=Strict` cookie scoped to `/api/v1/auth`, stored server-side as a SHA-256 hash. Rotation on every refresh; replay of a rotated token revokes the whole token family. Passwords hashed with scrypt (N=2^15, r=8, p=3) in a versioned format. |
| Authorisation | Permission strings (`bookings:create`, `finance:read`, …) grouped into roles stored in MongoDB. `ADMIN` holds `*`. New roles (receptionist, accountant, manager) are data, not code. Guests act through ownership-checked `/me` endpoints. |
| Validation | zod schemas on every input; unknown keys rejected; monetary values are integers (paise). |
| Consistency | MongoDB multi-document transactions with a retry runner (transient errors, write conflicts, duplicate-key races) and jittered back-off. Unique indexes are the last line of defence. |
| Idempotency | `Idempotency-Key` header on create-booking, record-payment and other retryable writes; stored request hash + response; DB-level unique keys on bookings/payments/OTA events guard against crash windows. |
| Audit | `auditLogs` written in the same transaction as the change they describe, with field-level before/after diffs. |
| Background work | BullMQ queues with retries, exponential back-off and idempotent job ids. A transactional outbox (notifications, channel sync requests) is written with the business change and dispatched after commit. |
| Real time | Socket.IO with JWT handshake; staff room receives booking/payment/inventory events. Redis adapter for multiple nodes. |
| Observability | pino JSON logs with request ids, `GET /health` (liveness) and `GET /ready` (Mongo + Redis), channel sync logs, failed-job visibility, optional error-tracker hook. |
| API versioning | All routes under `/api/v1`. Breaking changes ship as `/api/v2` modules mounted side by side. |
| Documentation | OpenAPI 3.1 generated from the route registry at `/api/docs` (Swagger UI) and `/api/docs/openapi.json`. |

## 1.6 Deployment topology

* **API**: N stateless containers behind a load balancer (sticky sessions not required; Socket.IO uses the Redis adapter and websocket transport).
* **Workers**: 1+ containers running `node dist/worker.js`. BullMQ guarantees a job is processed by one worker at a time; jobs are idempotent so retries are safe.
* **MongoDB**: replica set (Atlas or self-managed, 3 members) — required for transactions.
* **Redis**: managed Redis 6.2+ (or compatible). Not a system of record — losing it loses only queued work, which the outbox re-drives.
* **Static front-ends**: built with Vite and served from a CDN/static host; they call the API over HTTPS.
* **Uploads**: local disk, or Vercel Blob when its credentials are present.
* **Vercel**: the API can instead run as a function inside the website and admin projects (`src/vercel.ts`), with a scheduler calling `/api/cron` in place of the worker; see [09-operations.md](09-operations.md#vercel-website-admin-and-api).

See [09-operations.md](09-operations.md) for environment variables, backups and monitoring.
