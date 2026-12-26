# 9. Operations: Configuration, Deployment, Backups & Monitoring

## 9.1 Processes

| Process | Command | Scales | Notes |
|---|---|---|---|
| API | `node dist/index.js` | horizontally (stateless) | HTTP + Socket.IO. Set `RUN_WORKERS_IN_API=false` when dedicated workers run. |
| Worker | `node dist/worker.js` | 1+ | BullMQ workers + recurring jobs (hold expiry, pending-booking expiry, inventory horizon, check-in reminders, daily inventory check, notification sweep, channel ARI pushes). |
| Admin SPA | static files (`apps/admin/dist`) | CDN | Proxy `/api`, `/uploads`, `/socket.io` to the API (same origin keeps cookies first-party). |
| Website SPA | static files (`apps/web/dist`) | CDN | Same proxy rules. |

Recurring jobs are registered as BullMQ job schedulers, so running several workers never duplicates them; every handler is idempotent (conditional state transitions, dedupe keys).

## 9.2 Configuration (`apps/server/.env`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | | `development` | `production` enables secure defaults |
| `PORT` | | `4000` | HTTP port |
| `TRUST_PROXY` | | `0` | Proxy hops (for correct client IPs in rate limiting / audit) |
| `API_PUBLIC_URL`, `WEB_URL`, `ADMIN_URL` | | localhost | Used in links, webhook URLs and CORS defaults |
| `CORS_ORIGINS` | | WEB_URL, ADMIN_URL | Comma-separated allow-list |
| `MONGODB_URI` | ✔ | | **Replica set** connection string |
| `REDIS_URL` | prod ✔ | empty | Queues, rate limits, Socket.IO fan-out. Empty = in-process jobs (single instance only) |
| `QUEUE_DRIVER` | | `auto` | `bullmq` / `inline` override |
| `JWT_ACCESS_SECRET` | ✔ | | ≥ 32 chars; signs access, preview and booking tokens |
| `ACCESS_TOKEN_TTL_SECONDS` | | `900` | |
| `REFRESH_TOKEN_TTL_DAYS` | | `30` | |
| `COOKIE_SECURE` | prod ✔ | `false` | Must be `true` behind HTTPS |
| `COOKIE_DOMAIN` | | | Set when admin/web/api share a parent domain |
| `ENCRYPTION_KEY` | ✔ | | 64 hex chars; AES-256-GCM key for channel credentials. **Back it up** — losing it makes stored credentials unreadable |
| `PASSWORD_HASH_COST` | | `15` | scrypt cost exponent |
| `UPLOAD_DIR`, `MAX_UPLOAD_MB` | | `uploads`, `8` | Local image store |
| `LOG_LEVEL`, `LOG_PRETTY` | | `info`, `false` | JSON logs in production |
| `SMTP_*` | optional | | Email notifications (skipped and marked `SKIPPED` until set) |
| `WHATSAPP_*` | optional | | WhatsApp Cloud API; requires approved templates named `hms_<event>` |
| `API_DOCS_ENABLED` | | on in dev, off in production | Serves the API reference at `/api/docs` |

With `NODE_ENV=production` the server refuses to start if `COOKIE_SECURE` is not `true`, a public URL is not `https://`, `MONGODB_URI` is unset, or a secret still has its example value.

Generate secrets with `openssl rand -base64 48` (JWT) and `openssl rand -hex 32` (encryption key). Keep them in a secret manager, never in the repository.

Hotel-level business rules (hold minutes, cancellation rules, tax slabs, finance conventions, UPI ID, staff notification recipients) live in the database and are edited in **Admin → Settings**.

## 9.3 Local development

npm workspaces; run everything from the repository root.

```bash
npm install                           # all workspaces
cp apps/server/.env.example apps/server/.env   # then set JWT_ACCESS_SECRET and ENCRYPTION_KEY
npm run db:start                      # single-node MongoDB replica set on :27018 (uses local mongod)
ADMIN_EMAIL=… ADMIN_PASSWORD=… npm run create-admin   # first administrator; the database starts empty
npm run dev                           # starts MongoDB if needed, then API :4000, admin :5173, website :5174
npm test                              # integration tests (in-memory replica set)
npm run test:e2e                      # browser tests on an isolated, freshly seeded stack (:4100/:5273/:5274)
npm run db:stop                       # stop the local replica set
```

Without a local `mongod`, run `docker compose up -d mongo redis` instead and point `MONGODB_URI` at `mongodb://localhost:27017/hms?replicaSet=rs0`.

## 9.4 Production deployment

`docker-compose.yml` describes a complete single-host stack (MongoDB replica set, Redis, API, worker, admin and website behind nginx). For larger installations:

* **MongoDB**: managed replica set (e.g. MongoDB Atlas M10+, three nodes) with continuous backups / point-in-time restore. Transactions require a replica set; never run production on a standalone `mongod`.
* **Redis**: managed Redis 6.2+ with persistence (AOF). Redis is not the system of record — notifications live in the MongoDB outbox and the notification sweep re-queues anything lost, and ARI pushes can always be re-sent from the channel dashboard.
* **API**: 2+ containers behind a TLS-terminating load balancer; `TRUST_PROXY=1`, `COOKIE_SECURE=true`. Socket.IO uses the Redis adapter, so sticky sessions are not required when clients use the websocket transport.
* **Uploads**: mount a persistent volume at `UPLOAD_DIR`, or replace `LocalDiskStore` (`modules/content/storage.ts`) with an S3-compatible implementation.
* **Static SPAs**: build with `npm run build -w @hms/admin` and `npm run build -w @hms/web` and serve from a CDN, with `/api`, `/uploads` and `/socket.io` routed to the API.

### Render (API) + Vercel (website, admin)

1. **MongoDB Atlas:** create a cluster near the API and a database user; the connection string must name the database (`…/hms?…`).
2. **Render:** New → Blueprint, pick this repository (`render.yaml`) and fill in the prompted variables.
3. If Render gives the service a hostname other than `shelar-api.onrender.com`, change it in `apps/web/vercel.json` and `apps/admin/vercel.json`.
4. **Vercel:** import the repository twice, with root directories `apps/web` and `apps/admin`. On the admin project set `VITE_SOCKET_URL` to the API's `https://` origin (live updates connect to it directly).
5. Set `WEB_URL` and `ADMIN_URL` on Render to the final domains.
6. In the Render shell, create the first administrator: `ADMIN_EMAIL=… ADMIN_PASSWORD=… node apps/server/dist/cli/create-admin.js`.
7. Sign in and check that the audit log shows your own IP address. If not, adjust `TRUST_PROXY`: a wrong value makes unrelated visitors share rate limits.

### Single server (Docker Compose)

Ports are published on `127.0.0.1` only. Put an HTTPS reverse proxy in front of the website (`:8080`) and admin (`:8081`), then create the administrator with `docker compose --profile app exec -e ADMIN_EMAIL=… -e ADMIN_PASSWORD=… api node dist/cli/create-admin.js`.

## 9.5 Backup & recovery

| What | How | Frequency / retention |
|---|---|---|
| MongoDB (all business data) | Atlas continuous backup with point-in-time restore, or `mongodump --uri "$MONGODB_URI" --gzip --archive=hms-$(date +%F).gz` to off-site storage | Continuous / PITR 7 days; daily dumps kept 35 days; monthly kept 12 months |
| Uploaded images | Object-storage versioning, or nightly sync of `UPLOAD_DIR` | Daily |
| Secrets (`ENCRYPTION_KEY`, JWT secret) | Secret manager | On change |

**Restore drill (quarterly):** restore the latest dump into a staging cluster (`mongorestore --gzip --archive=… --drop`), start the API against it, run `GET /api/v1/admin/inventory/reconcile` (expect zero issues), compare the monthly summary for the last closed month with the production export, and log the elapsed time (target RTO 2 h, RPO 15 min with PITR).

## 9.6 Monitoring & alerting

| Signal | Where |
|---|---|
| Liveness / readiness | `GET /health`, `GET /ready` (MongoDB + Redis) for load balancer and orchestrator probes |
| Structured logs | pino JSON with `requestId` on every line; ship to your log platform; 5xx errors log the full stack |
| Failed jobs | BullMQ keeps failed jobs 14 days (queues `notifications`, `channels`, `maintenance`); alert on growth |
| Inventory integrity | Daily `inventory-check` job compares counters with bookings/holds/blocks and alerts staff on any difference; on demand at *Inventory → Reconcile* |
| Channel health | Channel dashboard: consecutive failures, last errors, failed inbound events (staff alert after 3 consecutive push failures and for every failed reservation) |
| Notifications | *Admin → Notifications*: `FAILED` / `SKIPPED` messages with the provider error |
| Audit | *Admin → Audit log*: every booking, payment, pricing, room, user, role, setting and content change with before/after values |

An error tracker (e.g. Sentry) can be added in `middleware/common.ts#errorHandler` and the worker's `failed` handler; it is not bundled.

## 9.7 Security checklist

- [x] Passwords hashed with scrypt (N=2¹⁵, r=8, p=3), versioned for future upgrades; constant-time comparison; unknown users take the same time.
- [x] Short-lived JWT access tokens in memory; refresh tokens rotated on every use, stored hashed, httpOnly + `SameSite=Strict` cookie scoped to `/api/v1/auth`, custom-header requirement against CSRF, reuse detection revokes the token family.
- [x] Server-side RBAC on every staff endpoint (admin-audience token + permission); guest access via ownership or a scoped, expiring booking token.
- [x] zod validation on every input; unknown shapes rejected; MongoDB operator keys stripped; regex search input escaped.
- [x] Rate limiting per IP and endpoint class (Redis-backed in production).
- [x] helmet security headers; CORS allow-list; JSON body limit 1 MB.
- [x] Uploads decoded and re-encoded with sharp (EXIF/GPS stripped, pixel limit, size limit, format allow-list); no SVG.
- [x] Spreadsheet exports neutralise formula injection.
- [x] Channel credentials encrypted at rest (AES-256-GCM) and never returned; webhook HMAC signatures with timestamp tolerance; HTTPS enforced for outbound endpoints in production.
- [x] No card data is stored or processed (no payment gateway in v1; UPI references only).
- [ ] Before go-live: HTTPS everywhere, `COOKIE_SECURE=true`, set the hotel's real UPI ID, configure SMTP, restrict MongoDB/Redis to private networks, enable backups and alerting.

## 9.8 Runbook

| Situation | Action |
|---|---|
| "Room shows unavailable but should be free" | *Inventory → Reconcile* (or `GET /admin/inventory/reconcile`). Expired holds are released every minute automatically. Repair only after reviewing the reported differences. |
| OTA reservation failed (overbooking or unmapped room) | *Channels → connection → Inbound events*: fix the mapping or free a room, then **Retry**. Contact the OTA if the guest must be relocated. |
| Channel pushes failing | Check the connection's last error and sync log; *Test connection*; *Sync now* re-sends the full ARI range once the endpoint recovers. |
| Guest paid by UPI | *Payments* → filter *Pending verification* → match the UTR on the bank statement → **Verify** (or **Reject** with a reason). |
| Wrong payment entered | **Void** it with a reason (it stays in the ledger) and record the correct entry. |
| Staff member leaves | *Users* → set status **Disabled** (sessions are revoked immediately). |
| Locked-out administrator | Another administrator resets the password from *Users*. If none is left, set another user's `roles` to `["ADMIN"]` in the database, then restart the API. |
