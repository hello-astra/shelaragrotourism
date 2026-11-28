import type { GuestBookingDTO, GuestPaymentMethod, QuoteDTO, RoomCategoryDTO, SiteContentDTO } from '@hms/shared';

export interface PublicBookingSettings {
  currency: string;
  timezone: string;
  checkInTime: string;
  checkOutTime: string;
  maxRoomsPerBooking: number;
  maxNights: number;
  maxAdvanceDays: number;
  holdMinutes: number;
  guestPaymentMethods: GuestPaymentMethod[];
  upiEnabled: boolean;
  cancellationPolicy: string;
  allowGuestCancellation: boolean;
  /** No-show protection rules that shape checkout. */
  guarantee: {
    advanceEnabled: boolean;
    advancePercent: number;
    minAdvance: number;
    advanceDueHours: number;
    payAtHotelOtp: boolean;
    payAtHotelMaxRooms: number;
    payAtHotelMaxNights: number;
  };
  /** The same rules in plain language. */
  guaranteePolicy: string[];
  today: string;
  /** NATIVE: this site's checkout. STAYFLEXI_EMBED: booking happens in the hotel's Stayflexi booking engine. */
  engine: { mode: 'NATIVE' } | { mode: 'STAYFLEXI_EMBED'; url: string; display: 'EMBED' | 'NEW_TAB' };
}

export interface PhoneVerificationStart {
  verificationId: string;
  expiresAt: string;
  resendAfterSeconds: number;
  devCode?: string;
}

export interface PhoneVerificationResult {
  phoneToken: string;
  expiresAt: string;
  payAtHotel: { allowed: boolean; reason?: string; message?: string };
}

export interface PublicSite {
  content: SiteContentDTO;
  preview: boolean;
  booking: PublicBookingSettings;
}

/** Room category as exposed on the public website (no internal flags). */
export type PublicCategory = Omit<RoomCategoryDTO, 'isActive' | 'createdAt' | 'updatedAt' | 'roomCount' | 'activeRoomCount'>;

export interface GuestBookingView extends GuestBookingDTO {
  cancellationPolicy?: string;
}

export interface BookingWithToken {
  booking: GuestBookingView;
  bookingToken: string;
}

export interface SearchParams {
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  rooms: number;
}

export interface SelectedRoom {
  key: string;
  categoryId: string;
  categoryName: string;
  slug: string;
  image?: string;
  adults: number;
  children: number;
}

export interface HoldState {
  id: string;
  token: string;
  expiresAt: string;
  quote: QuoteDTO;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
