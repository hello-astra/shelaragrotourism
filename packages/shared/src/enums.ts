/**
 * Domain enumerations shared by the API and both front-ends.
 * Each enum is a readonly tuple (for zod / Mongoose validation) plus a union type.
 */

export const BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Statuses whose nights are held in inventory. */
export const INVENTORY_HOLDING_STATUSES: readonly BookingStatus[] = ['PENDING', 'CONFIRMED', 'CHECKED_IN'];

export const BOOKING_SOURCES = ['WEBSITE', 'ADMIN', 'OTA', 'LEGACY'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const CREATED_VIA = ['GUEST', 'STAFF', 'INTEGRATION', 'IMPORT'] as const;
export type CreatedVia = (typeof CREATED_VIA)[number];

export const CHANNEL_CODES = [
  'DIRECT',
  'MAKEMYTRIP',
  'GOIBIBO',
  'AGODA',
  'BOOKING_COM',
  'EXPEDIA',
  'AIRBNB',
  'CLEARTRIP',
  'EASEMYTRIP',
  'YATRA',
  'STAYFLEXI',
  'GENERIC_API',
  'OTHER_OTA',
] as const;
export type ChannelCode = (typeof CHANNEL_CODES)[number];

/**
 * Channel managers this system connects to. OTAs are never connected directly (they
 * only grant API access to certified channel managers); the channel manager
 * distributes our availability to them and relays their reservations back.
 */
export const CHANNEL_MANAGER_CODES = ['STAYFLEXI', 'GENERIC_API'] as const satisfies readonly ChannelCode[];
export type ChannelManagerCode = (typeof CHANNEL_MANAGER_CODES)[number];

/** Selling channels a relayed or manually recorded OTA booking can be attributed to. */
export const OTA_CHANNEL_CODES = ['MAKEMYTRIP', 'GOIBIBO', 'AGODA', 'BOOKING_COM', 'EXPEDIA', 'AIRBNB', 'CLEARTRIP', 'EASEMYTRIP', 'YATRA', 'OTHER_OTA'] as const satisfies readonly ChannelCode[];
export type OtaChannelCode = (typeof OTA_CHANNEL_CODES)[number];

export const CHANNEL_LABELS: Record<ChannelCode, string> = {
  DIRECT: 'Direct',
  MAKEMYTRIP: 'MakeMyTrip',
  GOIBIBO: 'Goibibo',
  AGODA: 'Agoda',
  BOOKING_COM: 'Booking.com',
  EXPEDIA: 'Expedia',
  AIRBNB: 'Airbnb',
  CLEARTRIP: 'Cleartrip',
  EASEMYTRIP: 'EaseMyTrip',
  YATRA: 'Yatra',
  STAYFLEXI: 'Stayflexi',
  GENERIC_API: 'Generic API',
  OTHER_OTA: 'Other OTA',
};

export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods a guest may choose on the website. */
export const GUEST_PAYMENT_METHODS = ['CASH', 'UPI'] as const;
export type GuestPaymentMethod = (typeof GUEST_PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
};

/**
 * How a website booking is secured against no-shows.
 * ADVANCE: the guest pays part of the total by UPI before the booking is confirmed.
 * PAY_AT_HOTEL: nothing is paid online; the guest verifies their mobile and reconfirms before arrival.
 */
export const GUARANTEE_KINDS = ['ADVANCE', 'PAY_AT_HOTEL'] as const;
export type GuaranteeKind = (typeof GUARANTEE_KINDS)[number];

export const GUARANTEE_SECURED_BY = ['PAYMENT', 'GUEST', 'STAFF'] as const;
export type GuaranteeSecuredBy = (typeof GUARANTEE_SECURED_BY)[number];

/** Why the system released an unsecured booking automatically. */
export const GUARANTEE_RELEASE_REASONS = ['ADVANCE_UNPAID', 'NOT_RECONFIRMED', 'NOT_ARRIVED'] as const;
export type GuaranteeReleaseReason = (typeof GUARANTEE_RELEASE_REASONS)[number];

export const COLLECTION_BUCKETS = ['BANK', 'CASH'] as const;
export type CollectionBucket = (typeof COLLECTION_BUCKETS)[number];

export function collectionBucketOf(method: PaymentMethod): CollectionBucket {
  return method === 'CASH' ? 'CASH' : 'BANK';
}

export const PAYMENT_TYPES = ['PAYMENT', 'REFUND'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

export const PAYMENT_STATUSES = ['PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'VOIDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STAGES = ['ADVANCE', 'FINAL'] as const;
export type PaymentStage = (typeof PAYMENT_STAGES)[number];

export const BOOKING_PAYMENT_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID', 'REFUND_DUE'] as const;
export type BookingPaymentStatus = (typeof BOOKING_PAYMENT_STATUSES)[number];

export const ROOM_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const HOUSEKEEPING_STATUSES = ['CLEAN', 'DIRTY', 'INSPECTED'] as const;
export type HousekeepingStatus = (typeof HOUSEKEEPING_STATUSES)[number];

export const BLOCK_REASONS = ['MAINTENANCE', 'OWNER_USE', 'OUT_OF_ORDER', 'OTHER'] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

export const HOLD_STATUSES = ['ACTIVE', 'CONVERTED', 'RELEASED', 'EXPIRED'] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

export const RATE_RULE_TYPES = ['SEASONAL', 'DATE_OVERRIDE', 'OCCUPANCY', 'LEAD_TIME', 'LENGTH_OF_STAY'] as const;
export type RateRuleType = (typeof RATE_RULE_TYPES)[number];

export const ADJUSTMENT_KINDS = ['SET', 'PERCENT', 'AMOUNT'] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

export const DISCOUNT_KINDS = ['PERCENT', 'AMOUNT'] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

export const DISCOUNT_TYPES = ['PROMOTION', 'COUPON', 'MANUAL', 'OTA'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

/** Sales channels used for channel-specific pricing, promotions and coupons. */
export const SALES_CHANNELS = ['WEBSITE', 'ADMIN', 'OTA'] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];

export const CANCELLATION_MODES = ['AUTO', 'REQUEST'] as const;
export type CancellationMode = (typeof CANCELLATION_MODES)[number];

export const CANCELLATION_REQUEST_STATUSES = ['REQUESTED', 'APPROVED', 'REJECTED'] as const;
export type CancellationRequestStatus = (typeof CANCELLATION_REQUEST_STATUSES)[number];

export const FINANCE_PERIOD_BASES = ['CHECK_IN', 'STAY_NIGHT'] as const;
export type FinancePeriodBasis = (typeof FINANCE_PERIOD_BASES)[number];

export const COLLECTIONS_BASES = ['BOOKING_PERIOD', 'PAYMENT_DATE'] as const;
export type CollectionsBasis = (typeof COLLECTIONS_BASES)[number];

export const ADVANCE_RULES = ['BEFORE_CHECK_IN', 'MANUAL'] as const;
export type AdvanceRule = (typeof ADVANCE_RULES)[number];

export const CHANNEL_CONNECTION_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ERROR'] as const;
export type ChannelConnectionStatus = (typeof CHANNEL_CONNECTION_STATUSES)[number];

export const CHANNEL_EVENT_TYPES = ['RESERVATION_NEW', 'RESERVATION_MODIFIED', 'RESERVATION_CANCELLED'] as const;
export type ChannelEventType = (typeof CHANNEL_EVENT_TYPES)[number];

export const CHANNEL_EVENT_STATUSES = ['RECEIVED', 'PROCESSED', 'FAILED', 'IGNORED'] as const;
export type ChannelEventStatus = (typeof CHANNEL_EVENT_STATUSES)[number];

export const SYNC_OPERATIONS = [
  'PUSH_AVAILABILITY',
  'PUSH_RATES',
  'PUSH_RESTRICTIONS',
  'PUSH_RESERVATION',
  'FETCH_RESERVATIONS',
  'RECEIVE_WEBHOOK',
  'PROCESS_RESERVATION',
  'TEST_CONNECTION',
  'RECONCILE',
] as const;
export type SyncOperation = (typeof SYNC_OPERATIONS)[number];

export const SYNC_STATUSES = ['SUCCESS', 'FAILED', 'PARTIAL', 'SKIPPED'] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

/** Outbound reservation pushes (website / front-desk bookings shared with the channel manager). */
export const RESERVATION_PUSH_STATUSES = ['PENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;
export type ReservationPushStatus = (typeof RESERVATION_PUSH_STATUSES)[number];

/**
 * How guests book on the website:
 * NATIVE — this system's booking engine and checkout (payments stay on the website); bookings and
 *          availability are synchronised two-way with the channel manager.
 * STAYFLEXI_EMBED — the website shows Stayflexi's booking engine instead; Stayflexi owns availability,
 *          checkout and payment for website guests.
 */
export const WEBSITE_BOOKING_MODES = ['NATIVE', 'STAYFLEXI_EMBED'] as const;
export type WebsiteBookingMode = (typeof WEBSITE_BOOKING_MODES)[number];

export const BOOKING_ENGINE_DISPLAYS = ['EMBED', 'NEW_TAB'] as const;
export type BookingEngineDisplay = (typeof BOOKING_ENGINE_DISPLAYS)[number];

export const NOTIFICATION_EVENTS = [
  'BOOKING_CONFIRMED',
  'BOOKING_PENDING',
  'BOOKING_MODIFIED',
  'BOOKING_CANCELLED',
  'CANCELLATION_REQUESTED',
  'PAYMENT_RECEIVED',
  'PAYMENT_SUBMITTED',
  'CHECKIN_REMINDER',
  'RECONFIRM_REQUEST',
  'BOOKING_RELEASED',
  'ADMIN_NEW_BOOKING',
  'CHANNEL_SYNC_ERROR',
  'PASSWORD_RESET',
  'ENQUIRY_RECEIVED',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export const NOTIFICATION_CHANNELS = ['EMAIL', 'WHATSAPP', 'IN_APP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STATUSES = ['PENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const CONTENT_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const FEEDBACK_STATUSES = ['NEW', 'REVIEWED', 'PUBLISHED', 'ARCHIVED'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const ENQUIRY_STATUSES = ['NEW', 'RESPONDED', 'CLOSED'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

/** Icon names the website can render for "highlights" (lucide icon names). */
export const HIGHLIGHT_ICONS = [
  'Bath',
  'BedDouble',
  'Car',
  'Coffee',
  'Dumbbell',
  'Flower2',
  'Heart',
  'Leaf',
  'MapPin',
  'Mountain',
  'ShieldCheck',
  'Sparkles',
  'Star',
  'Sun',
  'Trees',
  'UtensilsCrossed',
  'Waves',
  'Wifi',
] as const;
export type HighlightIconName = (typeof HIGHLIGHT_ICONS)[number];

export const AUTH_AUDIENCES = ['web', 'admin'] as const;
export type AuthAudience = (typeof AUTH_AUDIENCES)[number];
