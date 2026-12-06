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
  /** Hotel UPI ID that checkout payments go to (null: online booking unavailable). */
  upi: { vpa: string; payeeName: string } | null;
  /** "Pay at the hotel" pays this advance by UPI at checkout: `below` up to a `threshold` total, `above` over it (paise). */
  cashAdvance: { threshold: number; below: number; above: number };
  cancellationPolicy: string;
  allowGuestCancellation: boolean;
  today: string;
  /** NATIVE: this site's checkout. STAYFLEXI_EMBED: booking happens in the hotel's Stayflexi booking engine. */
  engine: { mode: 'NATIVE' } | { mode: 'STAYFLEXI_EMBED'; url: string; display: 'EMBED' | 'NEW_TAB' };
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
