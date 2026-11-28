import type { BookingStatus, ChannelAdapterInfoDTO, ChannelCode, ChannelEventType, ChannelManagerCode, DateOnly } from '@hms/shared';
import type { ChannelConnectionDoc } from '../channel.models';

/** One night of availability, rate and restrictions for a mapped room type. */
export interface AriDay {
  date: DateOnly;
  available: number;
  /** Nightly rate for base occupancy in paise, after the connection's rate adjustment. */
  rate: number;
  extraAdultRate: number;
  extraChildRate: number;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minStay: number | null;
  maxStay: number | null;
}

export interface AriUpdate {
  categoryId: string;
  otaRoomTypeCode: string;
  otaRatePlanCode?: string;
  days: AriDay[];
}

export interface AriPushOptions {
  availability: boolean;
  rates: boolean;
  restrictions: boolean;
}

export interface PushResult {
  accepted: number;
  warnings?: string[];
}

/** Channel-neutral reservation, produced by every adapter. Money in paise. */
export interface NormalizedReservation {
  /** Unique per delivery attempt family; drives inbox idempotency. */
  eventId: string;
  type: ChannelEventType;
  otaReservationId: string;
  otaConfirmationCode?: string;
  /** Monotonic reservation version if the channel provides one (out-of-order protection). */
  version?: string;
  /** Original selling channel when the sender relays for several OTAs. */
  sourceChannel?: ChannelCode;
  /**
   * This system's booking ref when the channel manager reports a reservation that we pushed to it
   * (an echo). Such events never create a second booking.
   */
  externalRef?: string;
  checkIn: DateOnly;
  checkOut: DateOnly;
  guest: { name: string; email?: string; phone?: string };
  rooms: {
    otaRoomTypeCode: string;
    otaRatePlanCode?: string;
    adults: number;
    children: number;
    nightly?: { date: DateOnly; amount: number }[];
    total?: number;
  }[];
  total?: number;
  commission?: { amount?: number; percent?: number };
  paymentModel?: 'HOTEL_COLLECT' | 'OTA_COLLECT';
  specialRequests?: string;
  cancellationFee?: number;
}

/**
 * A website or front-desk booking shared with the channel manager so the room is closed on
 * every OTA. Deliberately carries NO money: no amounts, payment method, payment status or
 * references — payments stay with the website.
 */
export interface OutboundReservation {
  /** Unique per booking version (`{ref}:v{version}`): the channel manager can de-duplicate on it. */
  eventId: string;
  type: ChannelEventType;
  reservation: {
    /** This system's booking ref. */
    id: string;
    version: number;
    source: 'WEBSITE' | 'FRONT_DESK';
    status: BookingStatus;
    checkIn: DateOnly;
    checkOut: DateOnly;
    guest: { name: string; phone?: string; email?: string };
    rooms: { roomTypeCode: string; ratePlanCode?: string; adults: number; children: number }[];
    specialRequests?: string;
    createdAt: string;
  };
}

export interface WebhookRequest {
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
}

export interface AdapterContext {
  connection: ChannelConnectionDoc;
  credentials: Record<string, string>;
}

export interface ChannelAdapter extends Omit<ChannelAdapterInfoDTO, 'channel'> {
  channel: ChannelManagerCode;
  /** Optional channel limits used to chunk ARI pushes. */
  limits?: { maxDaysAhead?: number; maxDaysPerRequest?: number };
  testConnection(ctx: AdapterContext): Promise<{ ok: boolean; message: string }>;
  pushAri(ctx: AdapterContext, updates: AriUpdate[], opts: AriPushOptions): Promise<PushResult>;
  /** Sends one website / front-desk booking (new, modified or cancelled) to the channel manager. */
  pushReservation?(ctx: AdapterContext, reservation: OutboundReservation): Promise<void>;
  /** Verifies authenticity and parses an inbound webhook into reservations. */
  parseWebhook?(ctx: AdapterContext, req: WebhookRequest): Promise<NormalizedReservation[]>;
  /** Pull-model channels: reservations changed since `since`. */
  fetchReservations?(ctx: AdapterContext, since: Date): Promise<NormalizedReservation[]>;
  /** Pull-model channels: confirm receipt so the channel stops re-sending. */
  acknowledge?(ctx: AdapterContext, reservations: NormalizedReservation[]): Promise<void>;
}

/** Thrown when a channel call fails in a way that should be retried later. */
export class ChannelTransientError extends Error {
  constructor(
    message: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ChannelTransientError';
  }
}
