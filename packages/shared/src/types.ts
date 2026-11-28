/**
 * JSON shapes returned by the API (ids are strings, stay dates are 'YYYY-MM-DD',
 * instants are ISO strings, money is integer paise).
 */
import type {
  AdjustmentKind,
  AdvanceRule,
  AuthAudience,
  BlockReason,
  BookingEngineDisplay,
  BookingPaymentStatus,
  BookingSource,
  BookingStatus,
  CancellationMode,
  CancellationRequestStatus,
  ChannelCode,
  ChannelConnectionStatus,
  ChannelEventStatus,
  ChannelEventType,
  ChannelManagerCode,
  CollectionBucket,
  CollectionsBasis,
  ContentStatus,
  CreatedVia,
  DiscountKind,
  DiscountType,
  EnquiryStatus,
  FeedbackStatus,
  FinancePeriodBasis,
  GuaranteeKind,
  GuaranteeReleaseReason,
  GuaranteeSecuredBy,
  GuestPaymentMethod,
  HoldStatus,
  HousekeepingStatus,
  NotificationChannel,
  NotificationEvent,
  NotificationStatus,
  PaymentMethod,
  PaymentStage,
  PaymentStatus,
  PaymentType,
  RateRuleType,
  ReservationPushStatus,
  RoomStatus,
  SalesChannel,
  SyncOperation,
  SyncStatus,
  WebsiteBookingMode,
} from './enums';

export type Id = string;
export type ISODateTime = string;
export type DateOnlyString = string;

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ActorRef {
  userId?: Id;
  name: string;
}

/* ───────────── Identity ───────────── */

export interface UserDTO {
  _id: Id;
  name: string;
  email: string;
  phone?: string;
  roles: string[];
  permissions: string[];
  isStaff: boolean;
  status: 'ACTIVE' | 'DISABLED';
  lastLoginAt?: ISODateTime;
  createdAt: ISODateTime;
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: UserDTO;
}

export interface RoleDTO {
  _id: Id;
  key: string;
  name: string;
  description?: string;
  permissions: string[];
  isSystem: boolean;
  isStaff: boolean;
  userCount?: number;
}

/* ───────────── Rooms & inventory ───────────── */

export interface ImageDTO {
  url: string;
  alt?: string;
  mediaId?: Id;
}

export interface RoomCategoryDTO {
  _id: Id;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  images: ImageDTO[];
  amenities: string[];
  bedType?: string;
  sizeSqft?: number;
  view?: string;
  baseOccupancy: number;
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  basePrice: number;
  weekendPrice?: number | null;
  extraAdultPrice: number;
  extraChildPrice: number;
  isActive: boolean;
  featured: boolean;
  sortOrder: number;
  roomCount?: number;
  activeRoomCount?: number;
  createdAt?: ISODateTime;
  updatedAt?: ISODateTime;
}

export interface RoomDTO {
  _id: Id;
  number: string;
  categoryId: Id;
  categoryName?: string;
  floor?: string;
  status: RoomStatus;
  housekeeping: HousekeepingStatus;
  notes?: string;
}

export interface RoomBlockDTO {
  _id: Id;
  roomId: Id;
  roomNumber: string;
  categoryId: Id;
  startDate: DateOnlyString;
  endDate: DateOnlyString;
  reason: BlockReason;
  note?: string;
  status: 'ACTIVE' | 'RELEASED';
  createdBy?: ActorRef;
  createdAt: ISODateTime;
}

export interface InventoryDayDTO {
  categoryId: Id;
  date: DateOnlyString;
  totalRooms: number;
  booked: number;
  held: number;
  blocked: number;
  available: number;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minStay?: number | null;
  maxStay?: number | null;
}

export interface RoomBoardEntryDTO {
  room: RoomDTO;
  state: 'AVAILABLE' | 'RESERVED' | 'OCCUPIED' | 'BLOCKED';
  booking?: {
    _id: Id;
    ref: string;
    guestName: string;
    status: BookingStatus;
    checkIn: DateOnlyString;
    checkOut: DateOnlyString;
  };
  block?: { _id: Id; reason: BlockReason; note?: string };
  arrivingToday?: boolean;
  departingToday?: boolean;
}

/* ───────────── Pricing ───────────── */

export interface RateRuleDTO {
  _id: Id;
  name: string;
  type: RateRuleType;
  categoryIds: Id[];
  channels: SalesChannel[];
  startDate?: DateOnlyString | null;
  endDate?: DateOnlyString | null;
  daysOfWeek: number[];
  adjustment: { kind: AdjustmentKind; value: number };
  conditions: {
    minOccupancyPct?: number | null;
    maxOccupancyPct?: number | null;
    minLeadDays?: number | null;
    maxLeadDays?: number | null;
    minNights?: number | null;
  };
  priority: number;
  isActive: boolean;
  createdAt?: ISODateTime;
}

export interface DiscountRuleDTO {
  kind: DiscountKind;
  value: number;
  maxAmount?: number | null;
}

export interface PromotionDTO {
  _id: Id;
  name: string;
  slug: string;
  description?: string;
  image?: string;
  discount: DiscountRuleDTO;
  bookFrom?: DateOnlyString | null;
  bookTo?: DateOnlyString | null;
  stayFrom?: DateOnlyString | null;
  stayTo?: DateOnlyString | null;
  minNights?: number | null;
  categoryIds: Id[];
  channels: SalesChannel[];
  showOnWebsite: boolean;
  isActive: boolean;
  priority: number;
}

export interface CouponDTO {
  _id: Id;
  code: string;
  description?: string;
  discount: DiscountRuleDTO;
  validFrom?: DateOnlyString | null;
  validTo?: DateOnlyString | null;
  stayFrom?: DateOnlyString | null;
  stayTo?: DateOnlyString | null;
  minNights?: number | null;
  minAmount?: number | null;
  categoryIds: Id[];
  channels: SalesChannel[];
  usageLimit?: number | null;
  perGuestLimit?: number | null;
  usedCount: number;
  isActive: boolean;
  createdAt?: ISODateTime;
}

export interface NightlyRateDTO {
  date: DateOnlyString;
  rate: number;
}

export interface DiscountDTO {
  type: DiscountType;
  code?: string;
  label: string;
  amount: number;
}

export interface TaxDTO {
  label: string;
  ratePercent: number;
  amount: number;
}

export interface QuoteLineDTO {
  categoryId: Id;
  categoryName: string;
  adults: number;
  children: number;
  nightly: NightlyRateDTO[];
  roomCharge: number;
  extraGuestPerNight: number;
  extraGuestCharge: number;
  lineTotal: number;
}

export interface QuoteDTO {
  checkIn: DateOnlyString;
  checkOut: DateOnlyString;
  nights: number;
  channel: SalesChannel;
  lines: QuoteLineDTO[];
  roomNights: number;
  roomCharges: number;
  extraGuestCharges: number;
  discounts: DiscountDTO[];
  discountTotal: number;
  taxes: TaxDTO[];
  taxTotal: number;
  grandTotal: number;
  coupon?: { code: string; applied: boolean; message?: string };
}

export interface AvailabilityCategoryDTO {
  category: Pick<
    RoomCategoryDTO,
    | '_id'
    | 'name'
    | 'slug'
    | 'shortDescription'
    | 'images'
    | 'amenities'
    | 'bedType'
    | 'sizeSqft'
    | 'view'
    | 'baseOccupancy'
    | 'maxAdults'
    | 'maxChildren'
    | 'maxOccupancy'
  >;
  /** Rooms of this category free on every night of the stay. */
  available: number;
  /** False when sold out or a stay restriction applies. "ONLY_n_LEFT" and "OCCUPANCY" are informational. */
  bookable: boolean;
  /** STOP_SELL, MIN_STAY:3, MAX_STAY:7, CLOSED_TO_ARRIVAL, CLOSED_TO_DEPARTURE, SOLD_OUT, ONLY_2_LEFT, OCCUPANCY. */
  restrictions: string[];
  nightly: { date: DateOnlyString; available: number; rate: number }[];
  /** Price for one room for the whole stay at the requested occupancy (before booking-level discounts). */
  stayTotal: number;
  averageNightly: number;
}

export interface AvailabilityResponseDTO {
  checkIn: DateOnlyString;
  checkOut: DateOnlyString;
  nights: number;
  adults: number;
  children: number;
  rooms: number;
  categories: AvailabilityCategoryDTO[];
}

export interface HoldDTO {
  _id: Id;
  holdToken?: string;
  checkIn: DateOnlyString;
  checkOut: DateOnlyString;
  lines: { categoryId: Id; quantity: number }[];
  status: HoldStatus;
  expiresAt: ISODateTime;
  quote?: QuoteDTO;
}

/* ───────────── Bookings ───────────── */

export interface GuestDTO {
  name: string;
  email?: string;
  phone: string;
  address?: string;
  city?: string;
  country?: string;
}

export interface BookingRoomDTO {
  _id: Id;
  categoryId: Id;
  categoryName: string;
  roomId?: Id | null;
  roomNumber?: string | null;
  adults: number;
  children: number;
  nightly: NightlyRateDTO[];
  extraGuestPerNight: number;
  roomCharge: number;
  extraGuestCharge: number;
  lineTotal: number;
}

export interface BookingFinanceDTO {
  chargeable: number;
  paid: number;
  refunded: number;
  netPaid: number;
  bankAdvance: number;
  bankFinal: number;
  bankTotal: number;
  cashTotal: number;
  pendingVerification: number;
  balanceDue: number;
  refundDue: number;
  paymentStatus: BookingPaymentStatus;
}

export interface RemarkDTO {
  _id: Id;
  text: string;
  by?: ActorRef;
  at: ISODateTime;
}

export interface CancellationDTO {
  requestedAt?: ISODateTime;
  requestReason?: string;
  requestStatus?: CancellationRequestStatus;
  requestedBy?: ActorRef;
  feePercent?: number;
  fee?: number;
  reason?: string;
  cancelledAt?: ISODateTime;
  cancelledBy?: ActorRef;
  decidedAt?: ISODateTime;
  decidedBy?: ActorRef;
  decisionNote?: string;
}

/** No-show protection of a website booking (see settings.guarantee). */
export interface BookingGuaranteeDTO {
  kind: GuaranteeKind;
  /** Online payment (paise) that secures the booking; for pay-at-hotel bookings, paying it early also secures it. */
  advanceAmount: number;
  phoneVerifiedAt?: ISODateTime;
  /** The guest must pay the advance / reconfirm by this time, otherwise the booking is released. */
  deadline?: ISODateTime;
  /** When the guest is asked to reconfirm (pay-at-hotel bookings made well ahead). */
  reconfirmFrom?: ISODateTime;
  reconfirmRequestedAt?: ISODateTime;
  securedAt?: ISODateTime;
  securedBy?: GuaranteeSecuredBy;
  /** Staff asked to keep the room for a late arrival: never released automatically. */
  holdForArrival?: boolean;
  holdForArrivalBy?: ActorRef;
  released?: GuaranteeReleaseReason;
}

/** What a guest still has to do to keep their booking, computed from the guarantee, payments and settings. */
export interface GuaranteeStateDTO {
  kind: GuaranteeKind;
  /** PAY_ADVANCE: advance not paid yet · AWAIT_VERIFICATION: UPI reference submitted, staff checking · RECONFIRM: guest must confirm now · WAIT_TO_RECONFIRM: confirmation opens later. */
  action: 'PAY_ADVANCE' | 'AWAIT_VERIFICATION' | 'RECONFIRM' | 'WAIT_TO_RECONFIRM' | null;
  advanceAmount: number;
  /** Advance still to pay, after verified and submitted payments. */
  advanceOutstanding: number;
  deadline: ISODateTime | null;
  reconfirmFrom: ISODateTime | null;
  /** Unpaid pay-at-hotel bookings not checked in by this time on arrival day become no-shows. */
  arrivalReleaseAt: ISODateTime | null;
  secured: boolean;
}

export interface BookingPricingDTO {
  roomCharges: number;
  extraGuestCharges: number;
  discounts: DiscountDTO[];
  discountTotal: number;
  taxes: TaxDTO[];
  taxTotal: number;
  grandTotal: number;
  rateOverridden: boolean;
}

export interface BookingDTO {
  _id: Id;
  ref: string;
  source: BookingSource;
  channel: ChannelCode;
  createdVia: CreatedVia;
  channelRef?: { connectionId?: Id; otaReservationId?: string; otaConfirmationCode?: string };
  userId?: Id;
  guest: GuestDTO;
  checkIn: DateOnlyString;
  checkOut: DateOnlyString;
  nights: number;
  adults: number;
  children: number;
  rooms: BookingRoomDTO[];
  roomNights: number;
  pricing: BookingPricingDTO;
  otaCommission?: { amount: number; percent?: number | null; note?: string };
  noShowFee?: number;
  status: BookingStatus;
  preferredPaymentMethod?: PaymentMethod;
  finance: BookingFinanceDTO;
  guarantee?: BookingGuaranteeDTO;
  cancellation?: CancellationDTO;
  specialRequests?: string;
  remarks: RemarkDTO[];
  needsRoomAssignment: boolean;
  legacy?: { srNo?: number; sheet?: string; remarks?: string };
  confirmedAt?: ISODateTime;
  checkedInAt?: ISODateTime;
  checkedOutAt?: ISODateTime;
  cancelledAt?: ISODateTime;
  noShowAt?: ISODateTime;
  createdBy?: ActorRef;
  version: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/** Reduced booking view for guests (no internal remarks, audit or commission). */
export type GuestBookingDTO = Omit<BookingDTO, 'remarks' | 'otaCommission' | 'legacy' | 'createdBy'> & {
  cancellationPreview?: CancellationPreviewDTO;
  guaranteeState?: GuaranteeStateDTO | null;
  /** Plain-language no-show rules shown to the guest. */
  guaranteePolicy?: string[];
  payments: Pick<PaymentDTO, '_id' | 'type' | 'method' | 'amount' | 'reference' | 'paidAt' | 'status'>[];
  upi?: { vpa: string; payeeName: string } | null;
};

export interface CancellationPreviewDTO {
  allowed: boolean;
  mode: CancellationMode;
  feePercent: number;
  fee: number;
  refundable: number;
  reason?: string;
}

/* ───────────── Payments ───────────── */

export interface PaymentDTO {
  _id: Id;
  bookingId: Id;
  bookingRef: string;
  guestName?: string;
  type: PaymentType;
  method: PaymentMethod;
  collection: CollectionBucket;
  stage: PaymentStage;
  amount: number;
  reference?: string;
  paidAt: ISODateTime;
  paidOn: DateOnlyString;
  status: PaymentStatus;
  note?: string;
  recordedBy?: ActorRef;
  submittedByGuest: boolean;
  verifiedBy?: ActorRef;
  verifiedAt?: ISODateTime;
  voidedBy?: ActorRef;
  voidReason?: string;
  createdAt: ISODateTime;
}

/* ───────────── Finance ───────────── */

export interface RegisterRowDTO {
  srNo: number;
  bookingId: Id;
  ref: string;
  guestName: string;
  source: BookingSource;
  channel: ChannelCode;
  categories: string;
  rate: number;
  checkIn: DateOnlyString;
  checkOut: DateOnlyString;
  rooms: number;
  nights: number;
  roomNights: number;
  totalAmount: number;
  bankAdvance: number;
  bankFinal: number;
  cash: number;
  discount: number;
  otaCommission: number;
  refunded: number;
  balanceDue: number;
  remarks: string;
  status: BookingStatus;
  paymentStatus: BookingPaymentStatus;
}

export interface RegisterTotalsDTO {
  bookings: number;
  rooms: number;
  roomNights: number;
  totalAmount: number;
  bankAdvance: number;
  bankFinal: number;
  cash: number;
  discount: number;
  otaCommission: number;
  refunded: number;
  balanceDue: number;
}

export interface RegisterResponseDTO {
  from: DateOnlyString;
  to: DateOnlyString;
  basis: FinancePeriodBasis;
  cashHolderLabel: string;
  rows: RegisterRowDTO[];
  totals: RegisterTotalsDTO;
}

export interface FinancialSummaryDTO {
  period: string;
  from: DateOnlyString;
  to: DateOnlyString;
  bookings: number;
  roomNights: number;
  bankAdvance: number;
  bankFinal: number;
  bankTotal: number;
  cash: number;
  roomRevenue: number;
  extraGuestRevenue: number;
  feeRevenue: number;
  totalRevenue: number;
  discounts: number;
  taxes: number;
  otaCommission: number;
  netRevenue: number;
  refunds: number;
  outstanding: number;
  directBookings: number;
  otaBookings: number;
  legacyBookings: number;
  cancelledBookings: number;
}

export interface FinancialSummaryResponseDTO {
  basis: { period: FinancePeriodBasis; collections: CollectionsBasis };
  cashHolderLabel: string;
  months: FinancialSummaryDTO[];
  totals: FinancialSummaryDTO;
}

/* ───────────── Settings ───────────── */

export interface CancellationRuleDTO {
  daysBefore: number;
  feePercent: number;
}

export interface TaxSlabDTO {
  label: string;
  /** Applies when the nightly room rate is ≤ this amount (null = no upper bound). */
  maxNightlyRate: number | null;
  ratePercent: number;
}

export interface SettingsDTO {
  hotel: {
    name: string;
    timezone: string;
    currency: string;
    checkInTime: string;
    checkOutTime: string;
    address?: string;
    phone?: string;
    email?: string;
    gstin?: string;
  };
  booking: {
    holdMinutes: number;
    directBookingInitialStatus: 'PENDING' | 'CONFIRMED';
    pendingExpiryHours: number;
    maxAdvanceDays: number;
    maxRoomsPerBooking: number;
    maxNights: number;
    autoAssignRooms: boolean;
    weekendNights: number[];
    refPrefix: string;
    inventoryHorizonDays: number;
    allowCouponWithPromotion: boolean;
  };
  cancellation: {
    mode: CancellationMode;
    allowGuestCancellation: boolean;
    rules: CancellationRuleDTO[];
    noShowFeePercent: number;
    policyText: string;
  };
  payments: {
    enabledMethods: PaymentMethod[];
    guestMethods: GuestPaymentMethod[];
    upiVpa: string;
    upiPayeeName: string;
    allowGuestUpiReference: boolean;
  };
  finance: {
    periodBasis: FinancePeriodBasis;
    collectionsBasis: CollectionsBasis;
    advanceRule: AdvanceRule;
    extraGuestRevenue: 'ROOM' | 'OTHER';
    otaCommissionTreatment: 'EXPENSE' | 'NET';
    recognisePending: boolean;
    cashHolderLabel: string;
  };
  /** Taxes are added on top of room prices (exclusive). The slab is chosen by the net nightly amount. */
  tax: {
    enabled: boolean;
    slabs: TaxSlabDTO[];
  };
  notifications: {
    staffEmails: string[];
    staffWhatsApp: string[];
    reminderDaysBefore: number;
    reminderHour: number;
  };
  /** No-show protection for website bookings. */
  guarantee: {
    /** UPI bookings: advance required = max(advancePercent % of the total, minAdvance), capped at the total. Both 0 = no advance. */
    advancePercent: number;
    minAdvance: number;
    /** Hours the guest has to pay the advance (and submit the UPI reference) before the booking is released. */
    advanceDueHours: number;
    /** Pay-at-hotel bookings need the mobile number verified by a one-time code. */
    payAtHotelOtp: boolean;
    /** Ask pay-at-hotel guests to reconfirm this many hours before check-in time (0 = no reconfirmation). */
    reconfirmHours: number;
    /** Unconfirmed pay-at-hotel bookings are released this many hours before check-in time. */
    reconfirmDeadlineHours: number;
    /** 'HH:MM' on arrival day after which unpaid pay-at-hotel bookings not checked in become no-shows ('' = off). */
    arrivalReleaseTime: string;
    /** Active unpaid pay-at-hotel bookings allowed per mobile number (0 = no limit). */
    payAtHotelMaxActive: number;
    payAtHotelMaxRooms: number;
    payAtHotelMaxNights: number;
    /** Guests with this many past no-shows must pay the advance online (0 = off). */
    noShowLimit: number;
  };
  channels: {
    defaultRateAdjustmentPercent: number;
    ariPushDebounceSeconds: number;
    /** NATIVE: this system's checkout on the website. STAYFLEXI_EMBED: the website shows Stayflexi's booking engine. */
    websiteBookingMode: WebsiteBookingMode;
    /** The hotel's Stayflexi booking-engine link (from the Stayflexi dashboard). */
    bookingEngineUrl: string;
    bookingEngineDisplay: BookingEngineDisplay;
  };
  updatedAt?: ISODateTime;
}

/* ───────────── Content ───────────── */

export interface BannerDTO {
  id: string;
  imageUrl: string;
  title: string;
  subtitle?: string;
  ctaLabel?: string;
  ctaLink?: string;
}

export interface HighlightDTO {
  icon: string;
  title: string;
  description: string;
}

export interface SiteContentDTO {
  brand: { hotelName: string; tagline: string; logoUrl?: string; faviconUrl?: string };
  hero: { banners: BannerDTO[] };
  intro: { eyebrow?: string; title: string; body: string; imageUrl?: string };
  highlights: HighlightDTO[];
  amenities: string[];
  gallery: ImageDTO[];
  featuredCategoryIds: Id[];
  contact: {
    phone: string;
    email: string;
    whatsapp?: string;
    addressLine: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    mapEmbedUrl?: string;
    latitude?: number | null;
    longitude?: number | null;
  };
  social: { instagram?: string; facebook?: string; x?: string; youtube?: string; tripadvisor?: string };
  seo: { title: string; description: string; keywords: string[]; ogImage?: string };
  policies: { checkInTime: string; checkOutTime: string; houseRules: string[]; cancellationSummary: string };
  footer: { about: string };
}

export interface SiteContentStateDTO {
  draft: SiteContentDTO;
  published: SiteContentDTO | null;
  publishedAt?: ISODateTime;
  publishedBy?: ActorRef;
  updatedAt?: ISODateTime;
  hasUnpublishedChanges: boolean;
}

export interface PostDTO {
  _id: Id;
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  coverImage?: string;
  tags: string[];
  status: ContentStatus;
  publishedAt?: ISODateTime;
  author?: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface TestimonialDTO {
  _id: Id;
  name: string;
  location?: string;
  rating: number;
  text: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: ISODateTime;
}

export interface FaqDTO {
  _id: Id;
  question: string;
  answer: string;
  category?: string;
  sortOrder: number;
  isPublished: boolean;
  /** FAQ assistant training data (optional; FAQs without it are still matched on their question). */
  intent?: string;
  utterances?: string[];
  keywords?: string[];
  isQuickReply?: boolean;
}

/* ───────── FAQ assistant (website chat widget) ───────── */

/** Which matching layer produced the reply: local NLP, MongoDB text search, fuzzy search, or the logged fallback. */
export type ChatReplySource = 'nlp' | 'text' | 'fuzzy' | 'fallback';

export interface ChatReplyDTO {
  reply: string;
  source: ChatReplySource;
  /** Related questions (after an answer) or quick replies (after the fallback), ready to send back as-is. */
  suggestions: string[];
  /** Intent of the matched FAQ; absent on the fallback. */
  intent?: string;
}

export interface ChatWelcomeDTO {
  greeting: string;
  suggestions: string[];
}

export interface FeedbackDTO {
  _id: Id;
  name: string;
  email?: string;
  bookingRef?: string;
  rating: number;
  message: string;
  status: FeedbackStatus;
  createdAt: ISODateTime;
}

export interface EnquiryDTO {
  _id: Id;
  name: string;
  email: string;
  phone?: string;
  subject?: string;
  message: string;
  status: EnquiryStatus;
  createdAt: ISODateTime;
}

export interface MediaDTO {
  _id: Id;
  url: string;
  thumbUrl: string;
  originalName: string;
  mimeType: string;
  size: number;
  width: number;
  height: number;
  alt?: string;
  createdAt: ISODateTime;
}

/* ───────────── Channel manager ───────────── */

export interface ChannelAdapterInfoDTO {
  channel: ChannelManagerCode;
  displayName: string;
  description: string;
  capabilities: {
    pushAvailability: boolean;
    pushRates: boolean;
    pushRestrictions: boolean;
    /** Website / front-desk bookings are sent to the channel manager (booking details only, never payment data). */
    pushReservations: boolean;
    receiveReservations: 'WEBHOOK' | 'PULL' | 'NONE';
    reconcile: boolean;
  };
  credentialFields: { key: string; label: string; secret: boolean; required: boolean; hint?: string }[];
  /** How to obtain API access and what to configure on the channel manager's side. */
  accessNotes: string;
  /** Label for the channel manager's room-type identifier in mappings. */
  roomTypeLabel: string;
  /** Label for the channel manager's property identifier. */
  propertyCodeLabel: string;
}

export interface ChannelMappingDTO {
  categoryId: Id;
  categoryName?: string;
  otaRoomTypeCode: string;
  otaRatePlanCode?: string;
  active: boolean;
}

export interface ChannelConnectionDTO {
  _id: Id;
  channel: ChannelCode;
  name: string;
  status: ChannelConnectionStatus;
  propertyCode?: string;
  /** False for connections whose adapter no longer exists (e.g. direct OTA drafts from before the channel-manager model). */
  supported: boolean;
  settings: {
    pushAvailability: boolean;
    pushRates: boolean;
    pushRestrictions: boolean;
    pushReservations: boolean;
    rateAdjustmentPercent: number;
    endpointUrl?: string;
    /** Selling OTA to attribute relayed reservations to when the sender does not say. */
    defaultSourceChannel?: ChannelCode;
  };
  mappings: ChannelMappingDTO[];
  credentialKeys: string[];
  webhookUrl?: string;
  lastSync: {
    availabilityAt?: ISODateTime;
    ratesAt?: ISODateTime;
    reservationsAt?: ISODateTime;
    reservationPushedAt?: ISODateTime;
    lastStatus?: SyncStatus;
    lastError?: string;
  };
  health: { consecutiveFailures: number; lastError?: string; lastErrorAt?: ISODateTime };
  stats?: { bookings30d: number; revenue30d: number; failedEvents: number; pushed30d: number; failedPushes: number };
  createdAt: ISODateTime;
}

export interface ChannelSyncLogDTO {
  _id: Id;
  connectionId: Id;
  channel: ChannelCode;
  direction: 'OUTBOUND' | 'INBOUND';
  operation: SyncOperation;
  status: SyncStatus;
  items: number;
  summary?: string;
  error?: string;
  attempt: number;
  durationMs?: number;
  startedAt: ISODateTime;
}

export interface ChannelEventDTO {
  _id: Id;
  connectionId: Id;
  channel: ChannelCode;
  eventId: string;
  type: ChannelEventType;
  otaReservationId: string;
  status: ChannelEventStatus;
  bookingId?: Id;
  bookingRef?: string;
  error?: string;
  attempts: number;
  receivedAt: ISODateTime;
  processedAt?: ISODateTime;
}

/** A website / front-desk booking shared with the channel manager (latest state per booking). */
export interface ChannelReservationPushDTO {
  _id: Id;
  connectionId: Id;
  bookingId: Id;
  bookingRef: string;
  guestName: string;
  checkIn: DateOnlyString;
  checkOut: DateOnlyString;
  status: ReservationPushStatus;
  /** Last type sent (or about to be sent). */
  type: ChannelEventType;
  /** Monotonic per booking; lets the channel manager drop out-of-order updates. */
  version: number;
  attempts: number;
  error?: string;
  sentAt?: ISODateTime;
  updatedAt: ISODateTime;
}

/* ───────────── Notifications & audit ───────────── */

export interface NotificationDTO {
  _id: Id;
  event: NotificationEvent;
  channel: NotificationChannel;
  audience: 'GUEST' | 'STAFF';
  to?: string;
  subject?: string;
  body: string;
  status: NotificationStatus;
  attempts: number;
  lastError?: string;
  bookingId?: Id;
  readAt?: ISODateTime;
  createdAt: ISODateTime;
  sentAt?: ISODateTime;
}

export interface AuditLogDTO {
  _id: Id;
  at: ISODateTime;
  actor: { type: 'USER' | 'GUEST' | 'SYSTEM' | 'CHANNEL'; userId?: Id; name: string; ip?: string };
  action: string;
  entityType: string;
  entityId: Id;
  entityRef?: string;
  summary: string;
  changes?: { path: string; before: unknown; after: unknown }[];
  requestId?: string;
}

/* ───────────── Dashboard & analytics ───────────── */

export interface DashboardOverviewDTO {
  today: DateOnlyString;
  period: { from: DateOnlyString; to: DateOnlyString };
  kpis: {
    totalBookings: number;
    totalRooms: number;
    availableRooms: number;
    occupiedRooms: number;
    reservedRooms: number;
    blockedRooms: number;
    roomRevenue: number;
    totalRevenue: number;
    bankCollections: number;
    cashCollections: number;
    pendingPayments: number;
    pendingVerification: number;
    otaBookings: number;
    directBookings: number;
    arrivalsToday: number;
    departuresToday: number;
  };
  arrivals: DashboardStayDTO[];
  departures: DashboardStayDTO[];
  monthlyRevenue: { month: string; roomRevenue: number; totalRevenue: number; bank: number; cash: number }[];
  yearlyRevenue: { year: string; roomRevenue: number; totalRevenue: number }[];
  recentActivity: AuditLogDTO[];
  cashHolderLabel: string;
}

export interface DashboardStayDTO {
  _id: Id;
  ref: string;
  guestName: string;
  phone?: string;
  rooms: string;
  status: BookingStatus;
  balanceDue: number;
  channel: ChannelCode;
}

export interface AnalyticsKpisDTO {
  from: DateOnlyString;
  to: DateOnlyString;
  roomNightsSold: number;
  roomNightsAvailable: number;
  occupancyPct: number;
  roomRevenue: number;
  totalRevenue: number;
  adr: number;
  revpar: number;
  bookings: number;
  cancellations: number;
  cancellationRatePct: number;
  bankCollections: number;
  cashCollections: number;
  advanceCollections: number;
  finalCollections: number;
}

export interface TimeSeriesPointDTO {
  bucket: string;
  roomRevenue: number;
  totalRevenue: number;
  roomNights: number;
  bookings: number;
}

export interface OccupancyPointDTO {
  date: DateOnlyString;
  sold: number;
  available: number;
  occupancyPct: number;
}

export interface SourceBreakdownDTO {
  source: BookingSource;
  channel: ChannelCode;
  bookings: number;
  roomNights: number;
  revenue: number;
}

export interface CategoryPerformanceDTO {
  categoryId: Id;
  categoryName: string;
  roomNights: number;
  revenue: number;
  adr: number;
  bookings: number;
  occupancyPct: number;
}

export interface SessionInfo {
  audience: AuthAudience;
}
