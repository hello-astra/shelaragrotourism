import type { ChannelAdapterInfoDTO, ChannelCode, ChannelEventType, DateOnly } from '@hms/shared';
import { AppError } from '@/core/errors';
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

export interface WebhookRequest {
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
}

export interface AdapterContext {
  connection: ChannelConnectionDoc;
  credentials: Record<string, string>;
}

export interface ChannelAdapter extends Omit<ChannelAdapterInfoDTO, 'channel'> {
  channel: ChannelCode;
  /** Optional channel limits used to chunk ARI pushes. */
  limits?: { maxDaysAhead?: number; maxDaysPerRequest?: number };
  testConnection(ctx: AdapterContext): Promise<{ ok: boolean; message: string }>;
  pushAri(ctx: AdapterContext, updates: AriUpdate[], opts: AriPushOptions): Promise<PushResult>;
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

export const partnerAccessRequired = (displayName: string) =>
  new AppError(
    503,
    'CHANNEL_REQUIRES_PARTNER_ACCESS',
    `${displayName} connectivity is not available: it requires approved partner API access, specifications and credentials from ${displayName}. Until then, record ${displayName} bookings manually or relay them through your channel manager using the Generic API connection.`,
  );
