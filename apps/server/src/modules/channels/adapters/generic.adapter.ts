import { ariPayload, assertEndpoint, parseContractEvents, pingPayload, postSigned, reservationPayload, verifyContractRequest } from './contract';
import type { AdapterContext, ChannelAdapter } from './types';

export { contractWebhookSchema as genericWebhookSchema, signPayload } from './contract';

/*
 * Generic channel manager — the open signed-JSON contract (./contract.ts) for any channel
 * manager, PMS or integration platform that can implement it. Use the Stayflexi adapter
 * for Stayflexi.
 */

const auth = (ctx: AdapterContext) => ({
  signingSecret: ctx.credentials.outboundSecret || ctx.credentials.webhookSecret,
  bearerToken: ctx.credentials.outboundToken,
});

export const genericAdapter: ChannelAdapter = {
  channel: 'GENERIC_API',
  displayName: 'Other channel manager (open API)',
  description:
    'For any channel manager or integration platform that implements this system’s open JSON contract: bookings and availability are sent to its endpoint, and its OTA reservations arrive by signed webhook.',
  accessNotes:
    'Give the channel manager the webhook URL, the webhook secret and the contract (Docs → Channel manager integration). It sends reservations to the webhook and exposes an endpoint that receives bookings and availability.',
  roomTypeLabel: 'Room type code',
  propertyCodeLabel: 'Property code',
  capabilities: { pushAvailability: true, pushRates: true, pushRestrictions: true, pushReservations: true, receiveReservations: 'WEBHOOK', reconcile: false },
  credentialFields: [
    { key: 'webhookSecret', label: 'Inbound webhook secret', secret: true, required: true },
    { key: 'outboundSecret', label: 'Outbound signing secret (defaults to the inbound secret)', secret: true, required: false },
    { key: 'outboundToken', label: 'Outbound bearer token (optional)', secret: true, required: false },
  ],
  limits: { maxDaysAhead: 730, maxDaysPerRequest: 120 },

  async testConnection(ctx) {
    if (!ctx.credentials.webhookSecret) return { ok: false, message: 'Missing inbound webhook secret' };
    if (!ctx.connection.settings.endpointUrl) {
      return { ok: true, message: 'Inbound-only: share the webhook URL and secret with the channel manager. Set an endpoint URL to send bookings and availability.' };
    }
    await postSigned(assertEndpoint(ctx.connection.settings.endpointUrl), pingPayload(ctx.connection.propertyCode), auth(ctx));
    return { ok: true, message: 'Endpoint accepted a signed ping' };
  },

  async pushAri(ctx, updates, opts) {
    await postSigned(assertEndpoint(ctx.connection.settings.endpointUrl), ariPayload(ctx.connection.propertyCode, updates, opts), auth(ctx));
    return { accepted: updates.reduce((s, u) => s + u.days.length, 0) };
  },

  async pushReservation(ctx, reservation) {
    await postSigned(assertEndpoint(ctx.connection.settings.endpointUrl), reservationPayload(ctx.connection.propertyCode, reservation), auth(ctx));
  },

  async parseWebhook(ctx, req) {
    verifyContractRequest(req, ctx.credentials.webhookSecret);
    return parseContractEvents(req.rawBody);
  },
};
