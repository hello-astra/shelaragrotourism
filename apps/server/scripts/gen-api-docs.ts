/**
 * Generates docs/03-api.md from the route registry (the same source as /api/docs).
 *   npm run docs:api
 */
import fs from 'node:fs';
import path from 'node:path';
import { joinPath } from '@/core/http';
import { apiModules } from '@/routes';

const out: string[] = [];
out.push('# 3. API Reference');
out.push('');
out.push('> Generated from the route registry by `npm run docs:api`. The interactive OpenAPI 3.1 version (with request schemas) is served at `/api/docs`, and the raw document at `/api/docs/openapi.json`.');
out.push('');
out.push('## Conventions');
out.push('');
out.push('| Topic | Rule |');
out.push('|---|---|');
out.push('| Base URL | `/api/v1` (breaking changes ship under `/api/v2`) |');
out.push('| Auth | `Authorization: Bearer <access token>`; refresh with the `hms_rt_<audience>` httpOnly cookie via `POST /auth/refresh` (requires `X-Requested-With`) |');
out.push('| Staff endpoints | Require an **admin-audience** token from a user whose role is a staff role, plus the listed permission |');
out.push('| Money | Integers in paise (`450000` = ₹4,500.00) |');
out.push('| Dates | Stay dates are `YYYY-MM-DD` in the hotel time zone; timestamps are ISO-8601 UTC |');
out.push('| Idempotency | `Idempotency-Key` header on marked endpoints: same key + same body replays the first response (`Idempotent-Replayed: true`); same key + different body → `422 IDEMPOTENCY_KEY_REUSED`; concurrent duplicate → `409 IDEMPOTENCY_IN_PROGRESS` |');
out.push('| Errors | `{ "error": { "code": "ROOM_NOT_AVAILABLE", "message": "…", "details": …, "requestId": "…" } }` |');
out.push('| Pagination | `page` (1-based) and `pageSize` (≤ 200); list responses are `{ items, total, page, pageSize }` |');
out.push('| Rate limits | Per IP and class (default 300/min; auth 20/15 min; public writes 30/min; exports 10/min; webhooks 600/min) — `RateLimit` headers are returned |');
out.push('| Guest booking access | `X-Booking-Token` returned by checkout and booking lookup (24 h). Links in guest messages carry a token valid until a week after check-out as `?t=` |');
out.push('| Content preview | `X-Preview-Token` issued by `POST /admin/content/preview-token` |');
out.push('');
out.push('### Common error codes');
out.push('');
out.push('| Code | Status | Meaning |');
out.push('|---|---|---|');
for (const [code, status, meaning] of [
  ['VALIDATION_ERROR', 400, 'Request failed schema validation; `details` lists each issue'],
  ['UNAUTHENTICATED / TOKEN_EXPIRED / INVALID_TOKEN', 401, 'Missing, expired or invalid access token'],
  ['FORBIDDEN', 403, 'Authenticated but lacking the permission'],
  ['ROOM_NOT_AVAILABLE', 409, 'Not enough inventory; `details.nights` lists the nights that failed'],
  ['ROOM_OCCUPIED', 409, 'The chosen physical room is allocated on some nights'],
  ['HOLD_EXPIRED', 409, 'The checkout hold expired; search again'],
  ['BOOKING_VERSION_CONFLICT', 409, 'Someone else changed the booking; reload'],
  ['DUPLICATE_PAYMENT_REFERENCE', 409, 'The UTR / bank reference is already recorded'],
  ['DUPLICATE_OTA_RESERVATION', 409, 'A booking already exists for that OTA reservation id'],
  ['STAY_RESTRICTED', 422, 'Stop-sell, min/max stay or closed-to-arrival/departure (`details.reasons`)'],
  ['COUPON_*', 422, 'Coupon invalid, expired, exhausted or not applicable'],
  ['OWN_BOOKING_CHANGED', 422, 'The channel manager reported a change to a website / front-desk booking; staff review it instead of applying it automatically'],
  ['RATE_LIMITED', 429, 'Too many requests'],
]) {
  out.push(`| \`${code}\` | ${status} | ${meaning} |`);
}
out.push('');

let count = 0;
for (const mod of apiModules) {
  out.push(`## ${mod.tag}${mod.prefix.startsWith('admin') ? '' : ''}`);
  if (mod.description) out.push('', mod.description);
  out.push('');
  out.push('| Method | Path | Access | Summary |');
  out.push('|---|---|---|---|');
  for (const r of mod.routes) {
    count++;
    const access = r.permission
      ? [r.permission].flat().map((p) => `\`${p}\``).join(' + ')
      : r.anyPermission
        ? r.anyPermission.map((p) => `\`${p}\``).join(' or ')
        : r.staffOnly
          ? 'staff'
          : r.auth === 'required'
            ? 'signed in'
            : r.auth === 'optional'
              ? 'public (optional sign-in)'
              : 'public';
    const flags = [r.idempotency === 'required' ? '**Idempotency-Key required**' : r.idempotency ? 'Idempotency-Key optional' : ''].filter(Boolean).join(' ');
    out.push(`| ${r.method.toUpperCase()} | \`/api/v1${joinPath(mod.prefix, r.path)}\` | ${access} | ${r.summary.replace(/\|/g, '\\|')}${flags ? ` — ${flags}` : ''} |`);
  }
  out.push('');
}
out.push(`_${count} endpoints._`);
out.push('');

const target = path.resolve(process.cwd(), '../../docs/03-api.md');
fs.writeFileSync(target, out.join('\n'));
// eslint-disable-next-line no-console
console.log(`wrote ${count} endpoints to ${target}`);
process.exit(0);
