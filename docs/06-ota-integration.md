# 6. Channel Manager Integration (Stayflexi)

OTAs are **not** connected directly. MakeMyTrip, Booking.com, Expedia, Airbnb and the others only grant API access to certified channel managers, not to individual hotels (researched November 2026, see 6.9). So the hotel's channel manager, **Stayflexi**, holds the OTA connections, and this system connects to Stayflexi only.

```
 Website (own checkout,          ┌──────────────────────┐    availability    ┌──────────┐   rooms & rates   ┌──────────────────────┐
 UPI / pay at hotel)  ─┐         │  This system         │ ── + bookings ───▶ │          │ ────────────────▶ │ MakeMyTrip · Goibibo │
                       ├────────▶│  central inventory & │                    │ Stayflexi│                   │ Booking.com · Agoda  │
 Front desk (admin)   ─┘         │  booking engine      │ ◀── OTA bookings ─ │          │ ◀─ reservations ─ │ Expedia · Airbnb …   │
                                 └──────────────────────┘                    └──────────┘                   └──────────────────────┘
```

**The rule:** one inventory. A room booked anywhere is closed everywhere, whatever its payment status. Payments never leave the website: Stayflexi receives booking details only.

## 6.1 Two ways for website guests to book

Chosen in *Admin → Channel manager → How guests book on your website* (`settings.channels.websiteBookingMode`).

| | **Your website's checkout** (`NATIVE`, default) | **Stayflexi booking engine** (`STAYFLEXI_EMBED`) |
|---|---|---|
| Where guests book | This site's search, room hold and checkout | Stayflexi's booking engine, embedded on `/book` or opened in a new tab |
| Payment | On the website: UPI reference or pay at hotel, verified by staff. Never shared. | Inside Stayflexi's engine, with Stayflexi's payment settings |
| Availability for website guests | This system's inventory | Stayflexi's inventory |
| Sync needed for website bookings | Yes: every booking is pushed to Stayflexi (6.3) | No: they are created in Stayflexi directly ("zero sync") |
| Needs Stayflexi API access | Yes, for two-way sync | No, for the website itself. Still needed for Stayflexi bookings to reach the admin dashboard automatically. |

In embed mode the website never takes a room hold of its own: *Book now*, the search bar and the room pages all open the Stayflexi engine. The link (`bookingEngineUrl`) is the hotel's booking-engine URL from the Stayflexi dashboard; it must be `https://`.

## 6.2 What is shared

| Shared with Stayflexi | Never shared |
|---|---|
| Room type (mapped Stayflexi room type ID), check-in / check-out | Payment method |
| Adults / children per room | Amounts, rates, totals, balance |
| Guest name, phone, email; special requests | Payment status, UPI / bank references |
| Booking reference, status, version | |
| Rooms still free per room type and night | |
| *Optional, off by default:* rates and restrictions (normally managed in Stayflexi) | |

## 6.3 Outbound: website and front-desk bookings → Stayflexi

1. Any booking created or changed (`booking.created / updated / status` events) whose source is **WEBSITE** or **ADMIN** is queued for every active connection with *Share bookings* on. OTA bookings (they came from Stayflexi) and imported history are never sent back.
2. The latest state is kept per connection and booking in `channelReservationPushes` (status `PENDING → SENT | FAILED | SKIPPED`), and a debounced job (`settings.channels.ariPushDebounceSeconds`) sends it.
3. The message type follows the booking: `RESERVATION_NEW` the first time, `RESERVATION_MODIFIED` after, `RESERVATION_CANCELLED` once cancelled or a no-show. A booking cancelled before it was ever sent is skipped.
4. Each send increments a per-booking `version`; `eventId` is `{ref}:v{version}`, so Stayflexi can de-duplicate and drop out-of-order messages. A hash of the shared fields means a change Stayflexi cannot see (a payment, a remark) is not re-sent.
5. **Pending, unpaid bookings are sent too**: they hold the room, so the room must close everywhere.
6. Unmapped room categories fail the push with a clear message; transient errors (network, 429, 5xx) retry with back-off (8 attempts); staff can **Retry** from *Bookings sent* or the booking page.
7. A short lease on each push record prevents two workers sending the same booking concurrently.
8. *Share upcoming bookings* (connection ⋯ menu) sends every current and future website / front-desk booking not yet sent: for the first sync after connecting. It is manual because bookings already typed into Stayflexi by hand would be duplicated there.

Availability is pushed independently (6.5), so even without reservation pushes the room count closes on every OTA.

## 6.4 Inbound: OTA bookings → this system

1. Stayflexi POSTs reservations to the connection's webhook. The adapter verifies the request and normalises it.
2. Each event is upserted into the inbox (`channelEvents`, unique on connection + eventId) and claimed with a conditional update, so redeliveries are processed once (`DUPLICATE`).
3. Events older than an already-processed version of the same reservation are `IGNORED`.
4. Room types map to categories; unmapped codes fail with `UNMAPPED_ROOM_TYPE`.
5. `NEW` → `createBooking(source: OTA, createdVia: INTEGRATION)`: the same transactional engine as the website, so an OTA booking and a website booking can never take the same last room. With no capacity the event fails with `ROOM_NOT_AVAILABLE` and an **overbooking alert**, never an oversell. Staff free a room and **retry** the stored event.
6. `MODIFIED` → date change, room-set reconciliation, channel amounts and guest details. `CANCELLED` → engine cancellation with the channel's fee (default 0).
7. Attribution: the reservation's `channel` (e.g. `MAKEMYTRIP`), else the connection's default, else `STAYFLEXI`. `channel: "DIRECT"` means Stayflexi's own booking engine or front desk and is attributed to `STAYFLEXI`.
8. **Echoes of our own bookings.** If Stayflexi reports a reservation whose `externalRef` (or `id`) is one of our website / front-desk booking refs, it is not booked again. A matching echo is `IGNORED`. A real difference (other dates, a cancellation made in Stayflexi) fails with `OWN_BOOKING_CHANGED` and alerts staff instead of being applied: the booking's payments and guarantee are managed here, so staff make the change here, and it is then pushed back.

No payment transactions are created for OTA bookings. Their amounts and commission feed the register and OTA-vs-direct analytics.

## 6.5 Outbound availability (ARI)

Any inventory change (bookings, holds, blocks, room activation, restrictions, prices) publishes `inventory.changed`. For each active connection mapping an affected category the range is merged into `channelAriQueue` and pushed after the debounce window. **available = totalRooms − booked − held − blocked**. Rates (OTA channel price ± `rateAdjustmentPercent`) and restrictions are included only when switched on. Pushes are chunked to the adapter's limits and retried with back-off; three consecutive failures raise a staff alert.

## 6.6 The contract

Stayflexi does not publish its API ("Flex API") specification; it is issued to customers by their Stayflexi account manager. Until it is in hand, the Stayflexi adapter speaks this system's documented contract, which Stayflexi (or an integration relay) can implement. When the Flex API spec arrives, only the three wire functions in `apps/server/src/modules/channels/adapters/stayflexi.adapter.ts` change (`toStayflexiAvailability`, `toStayflexiReservation`, `fromStayflexiWebhook`). Scheduling, retries, idempotency, mapping and inventory stay as they are. The **Generic** adapter exposes the same contract for any other channel manager.

### Authentication

| Direction | Headers |
|---|---|
| Stayflexi → us | `X-HMS-Timestamp: <unix seconds>` and `X-HMS-Signature: sha256=<hex HMAC-SHA256(webhookSecret, "{timestamp}.{rawBody}")>` (timestamp within 5 minutes), **or**, for senders that cannot sign, `Authorization: Bearer <webhookSecret>` (Stayflexi adapter only) |
| us → Stayflexi | The same signature headers (signed with the webhook secret) plus `Authorization: Bearer <Stayflexi API key>` |

### Inbound webhook: `POST {API}/api/v1/webhooks/channels/{connectionId}`

```json
{
  "events": [
    {
      "eventId": "evt_8f2a91",
      "type": "RESERVATION_NEW",
      "reservation": {
        "id": "MMT-58231944",
        "externalRef": null,
        "confirmationCode": "NH7Q2K",
        "version": 1,
        "channel": "MAKEMYTRIP",
        "checkIn": "2026-12-24",
        "checkOut": "2026-12-26",
        "guest": { "name": "Karan Mehta", "email": "relay@ota.example", "phone": "+919811111111" },
        "rooms": [
          { "roomTypeCode": "VVRM", "ratePlanCode": "EP", "adults": 2, "children": 0,
            "nightly": [ { "date": "2026-12-24", "amount": 690000 }, { "date": "2026-12-25", "amount": 690000 } ] }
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
* `externalRef`: this system's booking ref when the reservation is one we pushed (6.4 step 8).
* Amount precedence: per-night `nightly` → per-room `total` → reservation `total` → our OTA-channel prices.
* Response (200 once authenticated): `{ "results": [ { "eventId", "status": "PROCESSED" | "DUPLICATE" | "IGNORED" | "FAILED", "bookingRef", "error", "errorCode" } ] }`. Retry only transport failures; `FAILED` events stay in the inbox for staff.

### Outbound booking: `POST {endpointUrl}`

```json
{
  "type": "RESERVATION_PUSH",
  "propertyCode": "SFX-4821",
  "generatedAt": "2026-11-28T10:15:00.000Z",
  "event": {
    "eventId": "SAT-2026-0142:v2",
    "type": "RESERVATION_MODIFIED",
    "reservation": {
      "id": "SAT-2026-0142",
      "version": 2,
      "source": "WEBSITE",
      "status": "CONFIRMED",
      "checkIn": "2026-12-24",
      "checkOut": "2026-12-27",
      "guest": { "name": "Asha Kulkarni", "phone": "9876543210", "email": "asha@example.com" },
      "rooms": [ { "roomTypeCode": "VVRM", "ratePlanCode": null, "adults": 2, "children": 0 } ],
      "specialRequests": null,
      "createdAt": "2026-11-20T08:02:11.000Z"
    }
  }
}
```

`source` is `WEBSITE` or `FRONT_DESK`. There are deliberately no amount or payment fields.

### Outbound availability: `POST {endpointUrl}`

```json
{
  "type": "ARI_UPDATE", "propertyCode": "SFX-4821", "currency": "INR", "amountsIn": "paise", "generatedAt": "2026-11-28T10:15:00.000Z",
  "updates": [ { "roomTypeCode": "VVRM", "ratePlanCode": null, "days": [ { "date": "2026-12-24", "available": 2 } ] } ]
}
```

`rate`, `extraAdultRate`, `extraChildRate` and `stopSell`, `closedToArrival`, `closedToDeparture`, `minStay`, `maxStay` are added per day only when rates / restrictions are switched on. *Test* sends `{"type":"PING"}`. Respond `2xx` to accept; `429` / `5xx` are retried (respecting `Retry-After`); other `4xx` are recorded as rejected.

## 6.7 Admin: Channel manager

* **Overview page:** connection health (last activity, bookings shared, OTA bookings received, items needing attention), how the sync works, what is and is not shared, the website booking-engine choice. The sidebar footer shows the live sync state on every page.
* **Connection page:** a setup checklist (hotel ID → API endpoint and key → room mapping → webhook → activate); connection settings with plain-language toggles (share bookings, send free rooms, send rates, send restrictions); write-only keys (AES-256-GCM, never returned); the webhook URL and format; tabs for **Room mapping**, **Bookings sent** (retry), **OTA bookings received** (details, retry) and **Activity log** (180 days). Actions: Test, Sync now, Activate / Pause, and in the ⋯ menu Share upcoming bookings, Rotate webhook secret, Delete.
* **Booking page:** a *Channel manager* card shows whether the booking reached Stayflexi (with retry), or that it came from it.
* Direct OTA connections created before this model are listed as unsupported and can only be removed.

## 6.8 Connecting Stayflexi (checklist)

1. Ask your Stayflexi account manager to enable **API access (Flex API)** for your hotel ID. Ask for the API endpoint, an API key, and their reservation-webhook format. Share 6.6 with them.
2. *Channel manager → Connect Stayflexi*. Store the webhook secret shown once (or rotate it later).
3. Enter the Stayflexi hotel ID, API endpoint and API key.
4. Map each room category to its Stayflexi room type ID.
5. Give Stayflexi the webhook URL and secret.
6. *Test*, then *Activate*. A full availability sync is scheduled. Use *Share upcoming bookings* only if those bookings are not already in Stayflexi.
7. If Stayflexi's Flex API format differs from the contract, adapt the three wire functions (6.6), add contract tests with recorded payloads, and keep the rest unchanged.

Until the connection is active, staff record OTA bookings from Stayflexi in *Bookings → New* with **Source = OTA**, the OTA, its reservation id and commission %. They consume the same inventory and are matched, not duplicated, if the same reservation later arrives through the integration.

## 6.9 Why a channel manager (research, November 2026)

| OTA | Direct access for a single hotel? |
|---|---|
| MakeMyTrip / Goibibo | No public supply API; hotels choose one of 80+ listed channel managers in the extranet ([Go-MMT](https://partners.go-mmt.com/support/solutions/articles/81000197192-how-can-i-map-my-property-s-channel-manager-with-ingo-mmt-extranet-)) |
| Booking.com | New connectivity providers paused; individual properties not accepted ([Connect](https://connect.booking.com/)) |
| Expedia | Connectivity Partner Program only; individual properties not accepted ([CPP](https://developers.expediagroup.com/supply/lodging/cpp/overview)) |
| Agoda | Questionnaire, self-certification and a multi-property pilot ([Agoda supply](https://developer.agoda.com/supply/docs/getting-started)) |
| Airbnb, Cleartrip, EaseMyTrip, Yatra | Partner-only or undocumented; through channel managers |
| iCal | Single-unit listings only, not hotel room types |

Programmes change; this is why OTA connectivity is delegated to the channel manager rather than built per OTA.
