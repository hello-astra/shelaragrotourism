import type { ChannelAdapterInfoDTO, ChannelCode } from '@hms/shared';
import { partnerAccessRequired, type ChannelAdapter } from './types';

/*
 * OTA partner programmes, as researched in November 2026 (sources in
 * docs/06-ota-integration.md). These adapters describe each programme but do NOT
 * implement it: the specifications are only available to approved partners, and
 * connections using them cannot be activated. Implementing one means replacing
 * these stubs with a real client once access, specs and test credentials exist.
 */

interface PartnerSpec {
  channel: ChannelCode;
  displayName: string;
  description: string;
  accessNotes: string;
  capabilities: ChannelAdapterInfoDTO['capabilities'];
  credentialFields: ChannelAdapterInfoDTO['credentialFields'];
}

function partnerAdapter(spec: PartnerSpec): ChannelAdapter {
  const unavailable = async (): Promise<never> => {
    throw partnerAccessRequired(spec.displayName);
  };
  return {
    ...spec,
    availability: 'REQUIRES_PARTNER_ACCESS',
    testConnection: unavailable,
    pushAri: unavailable,
  };
}

const ARI = { pushAvailability: true, pushRates: true, pushRestrictions: true };

export const partnerAdapters: ChannelAdapter[] = [
  partnerAdapter({
    channel: 'MAKEMYTRIP',
    displayName: 'MakeMyTrip',
    description: 'MakeMyTrip and Goibibo share one extranet (InGo-MMT, now “Connect by MakeMyTrip”).',
    accessNotes:
      'No public supply API is published. Hotels connect through one of the 80+ channel managers listed in the extranet, which issues a per-hotel access token to the chosen provider. Other providers can only be requested through the hotel’s MakeMyTrip business-development manager. Protocol, certification and commercial terms are not public.',
    capabilities: { ...ARI, receiveReservations: 'WEBHOOK', reconcile: false },
    credentialFields: [
      { key: 'hotelCode', label: 'MakeMyTrip hotel code', secret: false, required: true },
      { key: 'accessToken', label: 'Channel-manager access token', secret: true, required: true },
    ],
  }),
  partnerAdapter({
    channel: 'GOIBIBO',
    displayName: 'Goibibo',
    description: 'Goibibo inventory is managed through the shared MakeMyTrip (InGo-MMT) extranet.',
    accessNotes: 'Same access path as MakeMyTrip: through a listed channel manager. No separate public API.',
    capabilities: { ...ARI, receiveReservations: 'WEBHOOK', reconcile: false },
    credentialFields: [{ key: 'accessToken', label: 'Channel-manager access token', secret: true, required: true }],
  }),
  partnerAdapter({
    channel: 'AGODA',
    displayName: 'Agoda',
    description:
      'Agoda Supply APIs: YCS API (XML ARI via SetAriV2; BookingHint notifications followed by GetBookingDetails) and an OpenTravel “Direct Connect” API.',
    accessNotes:
      'The only programme with an open application route: submit Agoda’s connectivity questionnaire (no timeline given), then self-certify the required calls and pilot on 2–3 live properties. Authentication is OAuth 2.0 client credentials (API keys end at the end of 2026; client secrets last one year). ARI can be sent up to 730 days ahead in requests of at most 1 MB.',
    capabilities: { ...ARI, receiveReservations: 'PULL', reconcile: true },
    credentialFields: [
      { key: 'propertyId', label: 'Agoda property ID', secret: false, required: true },
      { key: 'clientId', label: 'OAuth client ID', secret: false, required: true },
      { key: 'clientSecret', label: 'OAuth client secret', secret: true, required: true },
    ],
  }),
  partnerAdapter({
    channel: 'BOOKING_COM',
    displayName: 'Booking.com',
    description: 'Booking.com Connectivity APIs (OTA XML 2003B, B.XML, JSON). Reservations are pull-only: poll about every 20 seconds and acknowledge.',
    accessNotes:
      'Booking.com has paused onboarding of new connectivity providers and does not accept direct connections from individual properties. Connect through a certified channel manager.',
    capabilities: { ...ARI, receiveReservations: 'PULL', reconcile: true },
    credentialFields: [
      { key: 'hotelId', label: 'Booking.com hotel ID', secret: false, required: true },
      { key: 'machineAccountToken', label: 'Machine account token', secret: true, required: true },
    ],
  }),
  partnerAdapter({
    channel: 'EXPEDIA',
    displayName: 'Expedia',
    description: 'Expedia Group Lodging Supply: Availability & Rates XML API and the GraphQL reservation webhook (notify, then fetch, then confirm).',
    accessNotes:
      'Expedia does not accept direct connections from individual properties. The Connectivity Partner Program requires property-distribution software, an API licence agreement, PCI compliance and end-to-end certification.',
    capabilities: { ...ARI, receiveReservations: 'WEBHOOK', reconcile: true },
    credentialFields: [
      { key: 'hotelId', label: 'Expedia hotel ID', secret: false, required: true },
      { key: 'clientId', label: 'OAuth client ID', secret: false, required: true },
      { key: 'clientSecret', label: 'OAuth client secret', secret: true, required: true },
    ],
  }),
  partnerAdapter({
    channel: 'AIRBNB',
    displayName: 'Airbnb',
    description: 'Airbnb’s API is partner-only.',
    accessNotes:
      'Airbnb reportedly does not accept new API access requests. Hotels list through a channel manager that already has an Airbnb integration. Calendar (iCal) sync suits single-unit listings only, not hotel room types.',
    capabilities: { pushAvailability: false, pushRates: false, pushRestrictions: false, receiveReservations: 'NONE', reconcile: false },
    credentialFields: [],
  }),
  ...(['CLEARTRIP', 'EASEMYTRIP', 'YATRA'] as const).map((channel) =>
    partnerAdapter({
      channel,
      displayName: { CLEARTRIP: 'Cleartrip', EASEMYTRIP: 'EaseMyTrip', YATRA: 'Yatra' }[channel],
      description: 'No documented public connectivity programme.',
      accessNotes:
        'These OTAs connect through channel managers configured in their extranet or by the account manager. Relay their bookings through your channel manager (Generic API connection) or record them manually.',
      capabilities: { pushAvailability: false, pushRates: false, pushRestrictions: false, receiveReservations: 'NONE', reconcile: false },
      credentialFields: [],
    }),
  ),
];
