import { ariPayload, assertEndpoint, parseContractEvents, pingPayload, postSigned, reservationPayload, verifyContractRequest } from './contract';
import type { AdapterContext, AriPushOptions, AriUpdate, ChannelAdapter, NormalizedReservation, OutboundReservation, WebhookRequest } from './types';

/*
 * Stayflexi — the hotel's channel manager. Stayflexi holds the OTA connections (MakeMyTrip,
 * Goibibo, Booking.com, Agoda, Expedia, Airbnb …); this system never talks to an OTA directly.
 *
 *   us → Stayflexi   availability per room type and night, and website / front-desk bookings
 *                    (booking details only — never amounts, payment method or payment status)
 *   Stayflexi → us   OTA reservations, modifications and cancellations (webhook)
 *
 * Stayflexi does not publish its API ("Flex API") specification; it is issued to customers
 * through their Stayflexi account manager. Until that specification is in hand, this adapter
 * speaks this system's documented contract (./contract.ts), which Stayflexi or an integration
 * relay can implement. When the Flex API specification arrives, only the three wire functions
 * below need to change — scheduling, retries, idempotency, mapping and inventory stay as they are.
 */

const auth = (ctx: AdapterContext) => ({ signingSecret: ctx.credentials.webhookSecret, bearerToken: ctx.credentials.apiKey });

/* ───── Wire format (replace with Stayflexi Flex API shapes once specified) ───── */

function toStayflexiAvailability(ctx: AdapterContext, updates: AriUpdate[], opts: AriPushOptions): unknown {
  return ariPayload(ctx.connection.propertyCode, updates, opts);
}

function toStayflexiReservation(ctx: AdapterContext, reservation: OutboundReservation): unknown {
  return reservationPayload(ctx.connection.propertyCode, reservation);
}

function fromStayflexiWebhook(ctx: AdapterContext, req: WebhookRequest): NormalizedReservation[] {
  // Signed requests are preferred; a bearer token is accepted for senders that cannot sign.
  verifyContractRequest(req, ctx.credentials.webhookSecret, { allowBearer: true });
  return parseContractEvents(req.rawBody);
}

/* ───── Adapter ───── */

const endpoint = (ctx: AdapterContext) => assertEndpoint(ctx.connection.settings.endpointUrl, 'the Stayflexi API endpoint');

export const stayflexiAdapter: ChannelAdapter = {
  channel: 'STAYFLEXI',
  displayName: 'Stayflexi',
  description:
    'Your channel manager. Stayflexi distributes your rooms to MakeMyTrip, Goibibo, Booking.com, Agoda, Expedia, Airbnb and the other OTAs. Website and front-desk bookings close the room in Stayflexi; OTA bookings arrive here and close it on the website.',
  accessNotes:
    'Ask your Stayflexi account manager to enable API access (Flex API) for your hotel ID. You need from Stayflexi: the API endpoint and an API key. Give Stayflexi: the webhook URL and webhook secret shown on this page, so OTA bookings are sent here. Then map each room category to its Stayflexi room type ID.',
  roomTypeLabel: 'Stayflexi room type ID',
  propertyCodeLabel: 'Stayflexi hotel ID',
  // Rates and restrictions are normally managed in Stayflexi; pushing them is optional.
  capabilities: { pushAvailability: true, pushRates: true, pushRestrictions: true, pushReservations: true, receiveReservations: 'WEBHOOK', reconcile: false },
  credentialFields: [
    { key: 'apiKey', label: 'Stayflexi API key', secret: true, required: false, hint: 'Issued by Stayflexi with API access. Sent as a bearer token.' },
    { key: 'webhookSecret', label: 'Webhook secret', secret: true, required: true, hint: 'Generated here. Give it to Stayflexi with the webhook URL.' },
  ],
  limits: { maxDaysAhead: 500, maxDaysPerRequest: 90 },

  async testConnection(ctx) {
    if (!ctx.credentials.webhookSecret) return { ok: false, message: 'Missing webhook secret — rotate it to generate one' };
    if (!ctx.connection.settings.endpointUrl) {
      return {
        ok: true,
        message: 'Ready to receive: give Stayflexi the webhook URL and secret. Add the Stayflexi API endpoint and key to send bookings and availability.',
      };
    }
    await postSigned(endpoint(ctx), pingPayload(ctx.connection.propertyCode), auth(ctx));
    return { ok: true, message: 'Stayflexi endpoint accepted a test message' };
  },

  async pushAri(ctx, updates, opts) {
    await postSigned(endpoint(ctx), toStayflexiAvailability(ctx, updates, opts), auth(ctx));
    return { accepted: updates.reduce((s, u) => s + u.days.length, 0) };
  },

  async pushReservation(ctx, reservation) {
    await postSigned(endpoint(ctx), toStayflexiReservation(ctx, reservation), auth(ctx));
  },

  async parseWebhook(ctx, req) {
    return fromStayflexiWebhook(ctx, req);
  },
};
