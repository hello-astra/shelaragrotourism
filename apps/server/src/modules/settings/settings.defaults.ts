import type { SettingsDTO } from '@hms/shared';

export const DEFAULT_SETTINGS: SettingsDTO = {
  hotel: {
    name: 'Shelar Agro Tourism',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    checkInTime: '13:00',
    checkOutTime: '11:00',
    address: 'Village Burdani, Mahabaleshwar-Tapola Road, Mahabaleshwar, Maharashtra',
    phone: '+91 93236 26381',
    email: 'shelaragrotourism@gmail.com',
    gstin: '',
  },
  booking: {
    holdMinutes: 15,
    directBookingInitialStatus: 'CONFIRMED',
    pendingExpiryHours: 24,
    maxAdvanceDays: 365,
    maxRoomsPerBooking: 6,
    maxNights: 30,
    autoAssignRooms: true,
    // Nights of Friday (5) and Saturday (6) use the weekend price.
    weekendNights: [5, 6],
    refPrefix: 'SAT',
    inventoryHorizonDays: 400,
    allowCouponWithPromotion: false,
  },
  cancellation: {
    mode: 'REQUEST',
    allowGuestCancellation: true,
    rules: [
      { daysBefore: 7, feePercent: 0 },
      { daysBefore: 2, feePercent: 50 },
      { daysBefore: 0, feePercent: 100 },
    ],
    noShowFeePercent: 100,
    policyText:
      'Free cancellation up to 7 days before arrival. 50% of the booking amount is charged for cancellations 2–6 days before arrival, and 100% within 48 hours of arrival or for no-shows.',
  },
  payments: {
    enabledMethods: ['CASH', 'UPI', 'BANK_TRANSFER'],
    guestMethods: ['CASH', 'UPI'],
    upiVpa: '',
    upiPayeeName: '',
    allowGuestUpiReference: true,
    // Website "pay at hotel": ₹1,500 advance by UPI at checkout up to a ₹4,000 total, ₹2,000 above it.
    cashAdvanceThreshold: 400000,
    cashAdvanceBelow: 150000,
    cashAdvanceAbove: 200000,
  },
  finance: {
    periodBasis: 'CHECK_IN',
    collectionsBasis: 'BOOKING_PERIOD',
    advanceRule: 'BEFORE_CHECK_IN',
    extraGuestRevenue: 'ROOM',
    otaCommissionTreatment: 'EXPENSE',
    recognisePending: false,
    cashHolderLabel: 'Kaka',
  },
  tax: {
    enabled: false,
    slabs: [
      { label: 'GST', maxNightlyRate: 750000, ratePercent: 5 },
      { label: 'GST', maxNightlyRate: null, ratePercent: 18 },
    ],
  },
  notifications: {
    staffEmails: [],
    staffWhatsApp: [],
    reminderDaysBefore: 1,
    reminderHour: 10,
  },
  channels: {
    defaultRateAdjustmentPercent: 0,
    ariPushDebounceSeconds: 5,
    // The website uses this system's checkout (payments stay on the website) until switched.
    websiteBookingMode: 'NATIVE',
    bookingEngineUrl: '',
    bookingEngineDisplay: 'EMBED',
  },
};
