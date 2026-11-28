import { z } from 'zod';
import {
  ADVANCE_RULES,
  BOOKING_ENGINE_DISPLAYS,
  CANCELLATION_MODES,
  COLLECTIONS_BASES,
  FINANCE_PERIOD_BASES,
  GUEST_PAYMENT_METHODS,
  PAYMENT_METHODS,
  WEBSITE_BOOKING_MODES,
  type SettingsDTO,
} from '@hms/shared';
import { badRequest } from '@/core/errors';
import { defineModule, route } from '@/core/http';
import { getSettings, updateSettingsSection } from './settings.service';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

const sectionSchemas = {
  hotel: z
    .object({
      name: z.string().trim().min(2).max(120),
      timezone: z.string().refine((tz) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Unknown time zone'),
      currency: z.literal('INR'),
      checkInTime: time,
      checkOutTime: time,
      address: z.string().max(300),
      phone: z.string().max(30),
      email: z.string().max(200),
      gstin: z.string().max(20),
    })
    .partial(),
  booking: z
    .object({
      holdMinutes: z.number().int().min(5).max(60),
      directBookingInitialStatus: z.enum(['PENDING', 'CONFIRMED']),
      pendingExpiryHours: z.number().int().min(0).max(720),
      maxAdvanceDays: z.number().int().min(1).max(730),
      maxRoomsPerBooking: z.number().int().min(1).max(20),
      maxNights: z.number().int().min(1).max(90),
      autoAssignRooms: z.boolean(),
      weekendNights: z.array(z.number().int().min(0).max(6)).max(7),
      refPrefix: z.string().regex(/^[A-Za-z]{2,5}$/, '2–5 letters'),
      inventoryHorizonDays: z.number().int().min(90).max(730),
      allowCouponWithPromotion: z.boolean(),
    })
    .partial(),
  cancellation: z
    .object({
      mode: z.enum(CANCELLATION_MODES),
      allowGuestCancellation: z.boolean(),
      rules: z.array(z.object({ daysBefore: z.number().int().min(0).max(365), feePercent: z.number().min(0).max(100) })).min(1).max(10),
      noShowFeePercent: z.number().min(0).max(100),
      policyText: z.string().max(2000),
    })
    .partial(),
  payments: z
    .object({
      enabledMethods: z.array(z.enum(PAYMENT_METHODS)).min(1),
      guestMethods: z.array(z.enum(GUEST_PAYMENT_METHODS)).min(1),
      upiVpa: z.string().trim().max(100).refine((v) => !v || /^[\w.-]{2,}@[\w.-]{2,}$/.test(v), 'Invalid UPI ID'),
      upiPayeeName: z.string().trim().max(100),
      allowGuestUpiReference: z.boolean(),
    })
    .partial(),
  finance: z
    .object({
      periodBasis: z.enum(FINANCE_PERIOD_BASES),
      collectionsBasis: z.enum(COLLECTIONS_BASES),
      advanceRule: z.enum(ADVANCE_RULES),
      extraGuestRevenue: z.enum(['ROOM', 'OTHER']),
      otaCommissionTreatment: z.enum(['EXPENSE', 'NET']),
      recognisePending: z.boolean(),
      cashHolderLabel: z.string().trim().min(1).max(40),
    })
    .partial(),
  tax: z
    .object({
      enabled: z.boolean(),
      slabs: z
        .array(z.object({ label: z.string().trim().min(1).max(30), maxNightlyRate: z.number().int().min(0).nullable(), ratePercent: z.number().min(0).max(50) }))
        .max(5),
    })
    .partial(),
  notifications: z
    .object({
      staffEmails: z.array(z.string().email()).max(10),
      staffWhatsApp: z.array(z.string().regex(/^[+\d][\d\s-]{6,18}$/)).max(10),
      reminderDaysBefore: z.number().int().min(0).max(14),
      reminderHour: z.number().int().min(0).max(23),
    })
    .partial(),
  guarantee: z
    .object({
      advancePercent: z.number().min(0).max(100),
      minAdvance: z.number().int().min(0).max(10_000_000),
      advanceDueHours: z.number().int().min(1).max(72),
      payAtHotelOtp: z.boolean(),
      reconfirmHours: z.number().int().min(0).max(336),
      reconfirmDeadlineHours: z.number().int().min(0).max(336),
      arrivalReleaseTime: z.union([time, z.literal('')]),
      payAtHotelMaxActive: z.number().int().min(0).max(20),
      payAtHotelMaxRooms: z.number().int().min(1).max(20),
      payAtHotelMaxNights: z.number().int().min(1).max(90),
      noShowLimit: z.number().int().min(0).max(10),
    })
    .partial(),
  channels: z
    .object({
      defaultRateAdjustmentPercent: z.number().min(-50).max(100),
      ariPushDebounceSeconds: z.number().int().min(1).max(300),
      websiteBookingMode: z.enum(WEBSITE_BOOKING_MODES),
      bookingEngineUrl: z.string().trim().max(500).url().refine((u) => /^https:\/\//i.test(u), 'Use the https:// link from Stayflexi').or(z.literal('')),
      bookingEngineDisplay: z.enum(BOOKING_ENGINE_DISPLAYS),
    })
    .partial(),
};

type Section = keyof typeof sectionSchemas;

/** Rules that span several fields of a section, checked against the merged (stored + patch) values. */
async function assertSectionConsistent(section: Section, patch: Record<string, unknown>): Promise<void> {
  if (section === 'channels') {
    const next = { ...(await getSettings()).channels, ...patch } as SettingsDTO['channels'];
    if (next.websiteBookingMode === 'STAYFLEXI_EMBED' && !next.bookingEngineUrl) {
      throw badRequest('VALIDATION_ERROR', 'Add your Stayflexi booking-engine link before switching the website to it');
    }
    return;
  }
  if (section !== 'guarantee') return;
  const next = { ...(await getSettings()).guarantee, ...patch } as SettingsDTO['guarantee'];
  if (next.reconfirmHours > 0 && next.reconfirmDeadlineHours >= next.reconfirmHours) {
    throw badRequest('VALIDATION_ERROR', 'The release deadline must be fewer hours before check-in than the reconfirmation request');
  }
}

export const settingsRoutes = defineModule({
  prefix: 'admin/settings',
  tag: 'Settings',
  routes: [
    route({
      method: 'get',
      path: '/',
      summary: 'Effective hotel settings',
      staffOnly: true,
      handler: () => getSettings(),
    }),
    ...(Object.keys(sectionSchemas) as Section[]).map((section) =>
      route({
        method: 'put',
        path: `/${section}`,
        summary: `Update ${section} settings`,
        permission: 'settings:manage',
        body: sectionSchemas[section] as z.ZodType<Record<string, unknown>>,
        handler: async ({ body, user }) => {
          await assertSectionConsistent(section, body as Record<string, unknown>);
          return updateSettingsSection(section, body as never, user);
        },
      }),
    ),
  ],
});
