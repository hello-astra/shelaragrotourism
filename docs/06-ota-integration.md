# 6. OTA Integration & Channel Management

The goal is to replace the external channel manager over time. That can only be done honestly where an OTA actually grants API access, so the integration layer is built as a **channel-neutral port with adapters**, and each OTA adapter is implemented only once partner access, specifications and test credentials exist.

## 6.1 What the OTAs actually offer (researched November 2026)

Legend: **[C]** confirmed on an official OTA page · **[V]** vendor/trade sources only · **[U]** not publicly documented.

| OTA | APIs | Reservation delivery | Access path | Direct for a single hotel? |
|---|---|---|---|---|
| MakeMyTrip / Goibibo (InGo-MMT, now "Connect by MakeMyTrip") | No public supply API [U] | Pushed by MMT per one vendor [V] | Hotel picks one of "more than 80" listed channel managers in the extranet, which issues a per-hotel access token; unlisted vendors only via the hotel's BD manager [C] | **No documented path** |
| Agoda | YCS API (SetAriV2 XML ARI; BookingHint + GetBookingDetails), OpenTravel "Direct Connect" API, content/promotions/messaging [C] | Notify (BookingHint) then pull details [C] | Questionnaire (no timeline), self-certification, pilot on 2–3 live properties; OAuth 2.0 client credentials (API keys end at end-2026) [C] | **Possible but unproven** — the only open application route |
| Booking.com | OTA XML 2003B, B.XML, JSON: rates & availability, reservations, content, promotions [C] | **Pull only**: poll ~every 20 s, then acknowledge [C] | New connectivity providers paused "until further notice"; individual properties not accepted [C] | **No** |
| Expedia Group | Availability & Rates XML API; GraphQL reservation webhook → fetch → confirm [C] | Webhook, then fetch & confirm [C] | Connectivity Partner Program: API licence, PCI compliance, certification; individual properties not accepted [C] | **No** |
| Airbnb | Partner-only API, reportedly closed to new requests [V] | — | Through a channel manager | No |
| Cleartrip / EaseMyTrip / Yatra | No documented programme [U] | [U] | Through channel managers configured in the extranet or by the account manager [V] | No documented path |
| iCal (any) | Agoda: only room types with exactly 1 unit [C]; Booking.com: only ≤1 unit per room type, disabled once an XML provider is connected; Expedia: Vrbo dashboard only [C] | — | — | **Not suitable for hotel room types** |

Sources: [Go-MMT partner help](https://partners.go-mmt.com/support/solutions/articles/81000197192-how-can-i-map-my-property-s-channel-manager-with-ingo-mmt-extranet-), [Go-MMT unlisted CM](https://partners.go-mmt.com/support/solutions/articles/81000197228-how-can-i-integrate-a-channel-manager-that-is-not-available-on-the-ingo-mmt-extranet-), [Agoda supply docs](https://developer.agoda.com/supply/docs/getting-started), [Agoda certification](https://developer.agoda.com/supply/docs/certification), [Agoda BookingHint](https://developer.agoda.com/supply/docs/booking-hint), [Agoda authentication](https://developer.agoda.com/supply/docs/authentication-2025), [Booking.com Connect](https://connect.booking.com/), [Booking.com reservations](https://developers.booking.com/connectivity/docs/reservations-api/reservations-overview), [Expedia lodging supply](https://developers.expediagroup.com/supply/lodging), [Expedia CPP](https://developers.expediagroup.com/supply/lodging/cpp/overview), [Agoda iCal](https://partnerhub.agoda.com/?p=103267), [Expedia iCal one-pager](https://host.expediagroup.com/content/dam/unified/partner/documents/one-pagers/iCal_onepager_en-us.pdf). Re-verify before starting any partner application — programmes change.

**Implication:** for this hotel, the realistic sequence is (1) keep the existing channel manager and connect *it* to this system through the Generic API contract (or its own PMS API, if it publishes one — some charge integration fees), (2) apply to Agoda's programme, (3) revisit the others periodically.

## 6.2 Architecture

```mermaid
flowchart LR
  subgraph Core["Central inventory & booking engine"]
    INV[(inventoryDays / roomNights)]
    ENG[Booking engine]
    PR[Pricing engine]
  end
  subgraph CH["modules/channels"]
    Q[(channelAriQueue<br/>debounced ranges)]
    W[ARI push job]
    INBOX[(channelEvents inbox<br/>unique connection+eventId)]
    PROC[Reservation processor]
    LOG[(channelSyncLogs)]
    REG[Adapter registry]
  end
  ADP1[Generic API adapter<br/>signed JSON]
  ADP2[Partner adapters<br/>MakeMyTrip · Agoda · Booking.com · Expedia …<br/>REQUIRES PARTNER ACCESS]

  ENG -- inventory.changed / rates changed --> Q --> W
  W --> REG --> ADP1 -- POST ARI --> EXT[(Channel manager / middleware)]
  EXT -- webhook --> ADP1 --> PROC
  PROC --> INBOX
  PROC --> ENG --> INV
  W --> LOG
  PROC --> LOG
  REG -.-> ADP2
```

### Adapter port (`modules/channels/adapters/types.ts`)

| Member | Purpose |
|---|---|
| `availability` | `AVAILABLE` or `REQUIRES_PARTNER_ACCESS`; connections using unavailable adapters cannot be activated |
| `capabilities` | ARI push (availability / rates / restrictions), reservation delivery style (`WEBHOOK` / `PULL` / `NONE`), reconciliation |
| `credentialFields` | Fields shown in the admin UI; values are stored AES-256-GCM encrypted and never returned |
| `limits` | Max days ahead / per request, used to chunk pushes |
| `testConnection(ctx)` | Validates credentials / endpoint |
| `pushAri(ctx, updates, opts)` | Sends availability, rates and restrictions; throws `ChannelTransientError` (retry, honours `Retry-After`) or a permanent error |
| `parseWebhook(ctx, req)` | Verifies authenticity (signatures, timestamps) and returns `NormalizedReservation[]` |
| `fetchReservations(ctx, since)` / `acknowledge(ctx, list)` | For pull-model channels (Booking.com style poll-then-ack) |

### Outbound ARI

1. Any inventory or rate change (bookings, holds, blocks, room activation, restrictions, rate rules, category prices) publishes `inventory.changed` after commit.
2. For each **active** connection mapping an affected category, the range is merged into `channelAriQueue` (`$min from`, `$max to`, `$addToSet categoryIds`) and a push job is scheduled with a debounce window (`settings.channels.ariPushDebounceSeconds`).
3. The job atomically takes the pending range, computes ARI from the central ledger — **available = totalRooms − booked − held − blocked**, rate from the pricing engine on the `OTA` channel with the connection's `rateAdjustmentPercent`, extra-guest rates, stop-sell / CTA / CTD / min / max stay — and pushes it in adapter-sized chunks.
4. On transient failure the range is put back and the job retries with exponential back-off (8 attempts). Three consecutive failures raise a staff alert. Every attempt is logged.

### Inbound reservations

1. The adapter verifies and normalises the request.
2. Each event is upserted into the **inbox** (`channelEvents`, unique on connection + eventId) and claimed with a conditional update, so redeliveries and concurrent deliveries are processed once (`DUPLICATE`).
3. Events carrying a version older than one already processed for the same reservation are `IGNORED` (out-of-order protection).
4. Room types are mapped to categories; unmapped codes fail with `UNMAPPED_ROOM_TYPE`.
5. `NEW` → `createBooking(source: OTA, createdVia: INTEGRATION, channel amounts, commission)` — the same transactional engine as the website, so an OTA booking and a website booking can never take the same last room. If there is no capacity the event fails with `ROOM_NOT_AVAILABLE` (**overbooking alert** to staff) instead of overselling; staff resolve it and **retry the stored event** from the dashboard.
6. `MODIFIED` → date change, room-set reconciliation (add/remove lines), channel amounts and guest details through the engine's modification functions.
7. `CANCELLED` → engine cancellation with the channel's fee (default 0).
8. Bookings are unique per `(channel, otaReservationId)`, so a reservation entered manually by staff during the transition and later delivered by an integration cannot be duplicated.

## 6.3 Generic API contract (implemented)

Use this to connect the current channel manager (if it supports custom endpoints), an integration platform, or any future partner.

### Inbound webhook

`POST {API}/api/v1/webhooks/channels/{connectionId}`

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `X-HMS-Timestamp` | Unix time in seconds (rejected if more than 5 minutes off) |
| `X-HMS-Signature` | `sha256=` + hex HMAC-SHA256 of `"{timestamp}.{rawBody}"` with the connection's webhook secret |

```json
{
  "events": [
    {
      "eventId": "evt_8f2a91",
      "type": "RESERVATION_NEW",
      "reservation": {
        "id": "MMT-58231944",
        "confirmationCode": "NH7Q2K",
        "version": 1,
        "channel": "MAKEMYTRIP",
        "checkIn": "2026-12-24",
        "checkOut": "2026-12-26",
        "guest": { "name": "Karan Mehta", "email": "relay@ota.example", "phone": "+919811111111" },
        "rooms": [
          {
            "roomTypeCode": "VVPR",
            "ratePlanCode": "EP",
            "adults": 2,
            "children": 0,
            "nightly": [
              { "date": "2026-12-24", "amount": 690000 },
              { "date": "2026-12-25", "amount": 690000 }
            ]
          }
        ],
        "total": 1380000,
        "commission": { "percent": 18 },
        "paymentModel": "OTA_COLLECT",
        "specialRequests": "Late arrival",
        "cancellationFee": 0
      }
    }
  ]
}
```

* `type`: `RESERVATION_NEW` · `RESERVATION_MODIFIED` · `RESERVATION_CANCELLED`. Amounts are integer paise.
* `channel` (optional) attributes the booking to the selling OTA when one sender relays several; otherwise the connection's `defaultSourceChannel` is used.
* Amount precedence: per-night `nightly` → per-room `total` → reservation `total` → hotel's own OTA-channel prices.
* Response (always 200 once authenticated): `{ "results": [ { "eventId", "status": "PROCESSED" | "DUPLICATE" | "IGNORED" | "FAILED", "bookingRef", "error", "errorCode" } ] }`. Senders should retry only transport failures; `FAILED` events stay in the inbox for staff.

### Outbound ARI

`POST {endpointUrl}` with the same signature headers (signed with the outbound secret, default = webhook secret) and an optional `Authorization: Bearer {outboundToken}`:

```json
{
  "type": "ARI_UPDATE",
  "propertyCode": "ARANYA-01",
  "currency": "INR",
  "amountsIn": "paise",
  "generatedAt": "2026-11-20T10:15:00.000Z",
  "updates": [
    {
      "roomTypeCode": "VVPR",
      "ratePlanCode": "EP",
      "days": [
        { "date": "2026-12-24", "available": 2, "rate": 793500, "extraAdultRate": 150000, "extraChildRate": 75000,
          "stopSell": false, "closedToArrival": false, "closedToDeparture": false, "minStay": 2, "maxStay": null }
      ]
    }
  ]
}
```

A `{"type":"PING"}` message is sent by *Test connection*. Respond `2xx` to accept; `429`/`5xx` are retried (respecting `Retry-After`); other `4xx` are logged as rejected.

## 6.4 Admin channel dashboard

* Adapters with an honest status badge (*Available* / *Requires partner access*) and the access notes above.
* Connections: status (DRAFT → ACTIVE ↔ PAUSED), health (consecutive failures, last error), last ARI and reservation sync, 30-day bookings and revenue, failed events.
* Mappings: room category ↔ OTA room-type code / rate-plan code (OTA room types are created in each extranet and mapped, never created by us).
* Actions: test connection, push ARI now, rotate webhook secret, retry failed events, reconciliation report (failed inbound events, pending ARI ranges, recent channel bookings, last sync attempts).
* Logs: every push, webhook and processing attempt with duration and error (kept 180 days).

## 6.5 Until an OTA is connected

Staff record OTA bookings from the existing channel manager in *Bookings → New* with **Source = OTA**, the OTA, its reservation id and commission %. They consume the same inventory, appear in OTA-vs-direct analytics and the register, and will be matched (not duplicated) if the same reservation later arrives through an integration.

## 6.6 Adding a partner adapter (checklist)

1. Obtain partner access, specifications, sandbox credentials and the certification test plan.
2. Implement `pushAri` (respect message size / date-range limits; send deltas), `parseWebhook` and/or `fetchReservations` + `acknowledge`, and `testConnection` in a new adapter; set `availability: 'AVAILABLE'`.
3. Map the OTA's occupancy-based pricing and restriction semantics (arrival-based vs stay-through min stay, room-level vs rate-level stop-sell) onto `AriDay`.
4. Store credentials per connection (they are encrypted); track expiry (e.g. Agoda client secrets last one year).
5. Never store card data: keep only the OTA's payment references (PCI scope stays with the OTA / payment provider).
6. Add contract tests with recorded sandbox payloads, then certify with the OTA.
