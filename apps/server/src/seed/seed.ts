/**
 * Development seed. Creates a complete, realistic dataset by driving the real
 * services (booking engine, payments, cancellations), so the data exercises the
 * same code paths as production.
 *
 *   npm run seed            # refuses to run on a database that already has bookings
 *   npm run seed -- --reset # drops the database first
 */
import mongoose from 'mongoose';
import { addDays, type ChannelCode, type DateOnly, type PaymentMethod } from '@hms/shared';
import { env } from '@/config/env';
import type { Actor } from '@/core/context';
import { hashPassword } from '@/core/crypto';
import { logger } from '@/core/logger';
import { connectMongo, disconnectMongo, syncIndexes } from '@/db/mongo';
import { drainInlineJobs } from '@/jobs/queue';
import { materialiseInventoryHorizon } from '@/jobs/maintenance';
import '@/jobs/registry';
import { Booking } from '@/modules/bookings/booking.model';
import { assignRoom, cancelBooking, createBooking, requestCancellation, transitionStatus } from '@/modules/bookings/booking.service';
import { createConnection, setMappings } from '@/modules/channels/channels.service';
import { Enquiry, Faq, Feedback, Post, SiteContent, Testimonial } from '@/modules/content/content.models';
import { recordPayment, submitGuestUpiPayment } from '@/modules/payments/payments.service';
import { Coupon, Promotion, RateRule } from '@/modules/pricing/pricing.models';
import { createBlock, createCategory, createRoom } from '@/modules/rooms/rooms.service';
import { hotelToday, invalidateSettingsCache, updateSettingsSection } from '@/modules/settings/settings.service';
import { Role } from '@/modules/users/role.model';
import { User } from '@/modules/users/user.model';
import { ensureSystemRoles } from '@/modules/users/users.service';
import { CATEGORY_SEED, FAQS, photo, POSTS, siteContent, TESTIMONIALS } from './data';

/* Deterministic pseudo-random numbers so every seed produces the same dataset shape. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20261119);
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));

const FIRST = ['Aarav', 'Vihaan', 'Ishaan', 'Kabir', 'Rohan', 'Arjun', 'Saanvi', 'Ananya', 'Diya', 'Meera', 'Priya', 'Neha', 'Sneha', 'Pooja', 'Rahul', 'Amit', 'Suresh', 'Kavya', 'Riya', 'Tanvi', 'Farah', 'Imran', 'Joseph', 'Sarah', 'Nikhil', 'Shreya'];
const LAST = ['Patil', 'Deshmukh', 'Kulkarni', 'Joshi', 'Shinde', 'Pawar', 'Jadhav', 'Gokhale', 'Mehta', 'Shah', 'Iyer', 'Nair', 'Reddy', 'Khan', 'Fernandes', 'Sharma', 'Verma', 'Bose', 'Gupta', 'Kapoor'];

function guest() {
  const first = pick(FIRST);
  const last = pick(LAST);
  return {
    name: `${first} ${last}`,
    phone: `+91 9${between(100000000, 999999999)}`,
    email: random() < 0.75 ? `${first}.${last}${between(1, 99)}@example.com`.toLowerCase() : undefined,
    city: pick(['Pune', 'Mumbai', 'Satara', 'Kolhapur', 'Nashik', 'Bengaluru', 'Hyderabad', 'Ahmedabad']),
  };
}

const ADMIN: Actor = { type: 'USER', name: 'Seed script', permissions: ['*'], isStaff: true };

async function main() {
  await connectMongo();
  const reset = process.argv.includes('--reset');
  if (reset) {
    await mongoose.connection.dropDatabase();
    logger.warn('database dropped');
  } else if (await Booking.estimatedDocumentCount()) {
    logger.error('The database already has bookings. Run with --reset to recreate it.');
    process.exit(1);
  }
  await syncIndexes();
  await ensureSystemRoles();
  invalidateSettingsCache();

  /* ── Settings ── */
  await updateSettingsSection(
    'hotel',
    {
      name: 'Shelar Agro Tourism',
      address: 'Village Burdani, Mahabaleshwar-Tapola Road, Mahabaleshwar, Maharashtra',
      phone: '+91 93236 26381',
      email: 'shelaragrotourism@gmail.com',
      gstin: '',
    },
    ADMIN,
  );
  // A deliberately non-routable UPI handle: replace it with the hotel's real UPI ID before go-live.
  await updateSettingsSection('payments', { upiVpa: 'shelaragrotourism@example', upiPayeeName: 'Shelar Agro Tourism' }, ADMIN);
  await updateSettingsSection('booking', { refPrefix: 'SAT' }, ADMIN);
  await updateSettingsSection('notifications', { staffEmails: [] }, ADMIN);

  /* ── Roles & users ── */
  await Role.insertMany([
    {
      key: 'RECEPTIONIST',
      name: 'Receptionist',
      description: 'Front desk: bookings, check-in/out, payments',
      isStaff: true,
      permissions: ['dashboard:view', 'bookings:read', 'bookings:create', 'bookings:update', 'bookings:status', 'payments:read', 'payments:record', 'payments:verify', 'rooms:read', 'inventory:read', 'notifications:read'],
    },
    {
      key: 'ACCOUNTANT',
      name: 'Accountant',
      description: 'Payments, register, reports and exports',
      isStaff: true,
      permissions: ['dashboard:view', 'bookings:read', 'bookings:export', 'payments:read', 'payments:record', 'payments:verify', 'payments:refund', 'finance:read', 'finance:export', 'finance:import', 'analytics:read'],
    },
  ]);
  const users = [
    { name: 'Hotel Administrator', email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD, roles: ['ADMIN'] },
    { name: 'Ganesh More', email: 'frontdesk@hotel.local', password: 'FrontDesk!2026', roles: ['RECEPTIONIST'] },
    { name: 'Sunita Bhave', email: 'accounts@hotel.local', password: 'Accounts!2026', roles: ['ACCOUNTANT'] },
    { name: 'Asha Kulkarni', email: 'guest@example.com', password: 'Guest!2026', roles: ['GUEST'], phone: '+91 98220 11223' },
  ];
  for (const u of users) await User.create({ name: u.name, email: u.email, phone: (u as { phone?: string }).phone, passwordHash: await hashPassword(u.password), roles: u.roles });
  const admin = (await User.findOne({ email: env.SEED_ADMIN_EMAIL }).lean())!;
  const staff: Actor = { type: 'USER', userId: String(admin._id), name: admin.name, permissions: ['*'], isStaff: true };
  const guestUser = (await User.findOne({ email: 'guest@example.com' }).lean())!;

  /* ── Rooms ── */
  const categories: { id: string; name: string; roomIds: string[] }[] = [];
  for (const [i, c] of CATEGORY_SEED.entries()) {
    const category = await createCategory(
      {
        name: c.name,
        slug: c.slug,
        shortDescription: c.shortDescription,
        description: c.description,
        images: c.images.map((id, n) => ({ url: photo(id), alt: `${c.name} — photo ${n + 1}` })),
        amenities: c.amenities,
        bedType: c.bedType,
        sizeSqft: c.sizeSqft,
        view: c.view,
        baseOccupancy: c.baseOccupancy,
        maxAdults: c.maxAdults,
        maxChildren: c.maxChildren,
        maxOccupancy: c.maxOccupancy,
        basePrice: c.basePrice,
        weekendPrice: c.weekendPrice,
        extraAdultPrice: c.extraAdultPrice,
        extraChildPrice: c.extraChildPrice,
        isActive: true,
        featured: c.featured,
        sortOrder: i,
      },
      staff,
    );
    const roomIds: string[] = [];
    for (const number of c.rooms) roomIds.push(String((await createRoom({ number, categoryId: String(category._id), floor: c.floor }, staff))._id));
    categories.push({ id: String(category._id), name: c.name, roomIds });
  }
  await materialiseInventoryHorizon();
  const today = await hotelToday();
  const year = Number(today.slice(0, 4));

  /* ── Pricing ── */
  await RateRule.insertMany([
    { name: 'Christmas & New Year peak', type: 'SEASONAL', startDate: `${year}-12-20`, endDate: `${year + 1}-01-03`, adjustment: { kind: 'PERCENT', value: 25 }, priority: 10 },
    { name: 'New Year’s Eve', type: 'DATE_OVERRIDE', categoryIds: [categories[0].id], startDate: `${year}-12-31`, endDate: `${year}-12-31`, adjustment: { kind: 'SET', value: 850000 }, priority: 10 },
    { name: 'Monsoon value season', type: 'SEASONAL', startDate: `${year + 1}-06-15`, endDate: `${year + 1}-09-15`, adjustment: { kind: 'PERCENT', value: -15 } },
    { name: 'Stay 4 nights, save 10%', type: 'LENGTH_OF_STAY', conditions: { minNights: 4 }, adjustment: { kind: 'PERCENT', value: -10 } },
    { name: 'High demand (80%+ occupancy)', type: 'OCCUPANCY', conditions: { minOccupancyPct: 80 }, adjustment: { kind: 'PERCENT', value: 12 }, channels: ['WEBSITE', 'OTA'] },
  ]);
  await Promotion.insertMany([
    {
      name: 'Book direct: 5% off + breakfast',
      slug: 'book-direct',
      description: 'Our best rate is always on our own website. Book direct for 5% off the best available rate, breakfast for two and late check-out when available.',
      discount: { kind: 'PERCENT', value: 5 },
      channels: ['WEBSITE'],
      showOnWebsite: true,
      image: photo('photo-1414235077428-338989a2e8c0', 1200),
    },
    {
      name: 'Weekday escape',
      slug: 'weekday-escape',
      description: 'Stay three nights or more arriving Sunday to Wednesday and save 12% on your room.',
      discount: { kind: 'PERCENT', value: 12, maxAmount: 600000 },
      minNights: 3,
      channels: ['WEBSITE'],
      showOnWebsite: true,
      image: photo('photo-1445019980597-93fa8acb246c', 1200),
      priority: 1,
    },
  ]);
  await Coupon.insertMany([
    { code: 'WELCOME10', description: '10% off your first direct booking (up to ₹1,500)', discount: { kind: 'PERCENT', value: 10, maxAmount: 150000 }, perGuestLimit: 1, channels: ['WEBSITE'] },
    { code: 'FESTIVE500', description: '₹500 off stays of ₹8,000 or more', discount: { kind: 'AMOUNT', value: 50000 }, minAmount: 800000, usageLimit: 100, channels: ['WEBSITE', 'ADMIN'] },
    { code: 'CORP15', description: 'Corporate partners: 15% off', discount: { kind: 'PERCENT', value: 15 }, channels: ['ADMIN'] },
  ]);

  /* ── Website content ── */
  const content = siteContent(categories.map((c) => c.id));
  await SiteContent.create({ _id: 'site', draft: content, published: content, publishedAt: new Date(), publishedBy: { name: admin.name } });
  await Post.insertMany(POSTS.map((p, i) => ({ ...p, status: 'PUBLISHED', publishedAt: new Date(Date.now() - (i + 1) * 9 * 86_400_000), author: 'Team Shelar' })));
  await Testimonial.insertMany(TESTIMONIALS.map((t, i) => ({ ...t, sortOrder: i })));
  await Faq.insertMany(FAQS.map((f, i) => ({ ...f, sortOrder: i })));
  await Feedback.insertMany([
    { name: 'Nikhil Shah', email: 'nikhil@example.com', rating: 5, message: 'Loved the strawberry farm visit and the sunrise from our lanai. Housekeeping was excellent.', status: 'NEW' },
    { name: 'Riya Kapoor', rating: 3, message: 'Great views but the Wi-Fi in room 104 was patchy in the evening.', status: 'NEW' },
  ]);
  await Enquiry.insertMany([
    { name: 'Corporate Travel Desk', email: 'travel@example.com', phone: '+91 22 5555 0000', subject: 'Offsite for 18 people in February', message: 'We are planning a two-night offsite for 18 people in the second week of February. Please share a group quote including meals and a meeting room.' },
  ]);

  /* ── Channel connections ── */
  const relay = await createConnection({ channel: 'GENERIC_API', name: 'Channel manager relay', settings: { defaultSourceChannel: 'MAKEMYTRIP' } }, staff);
  await setMappings(
    relay.connection._id,
    categories.map((c, i) => ({ categoryId: c.id, otaRoomTypeCode: ['VVRM', 'TTRM'][i], otaRatePlanCode: 'EP' })),
    staff,
  );
  await createConnection({ channel: 'MAKEMYTRIP', name: 'MakeMyTrip (awaiting partner access)', propertyCode: '' }, staff);

  /* ── Bookings ── */
  const otaChannels: ChannelCode[] = ['MAKEMYTRIP', 'AGODA', 'BOOKING_COM', 'GOIBIBO'];
  let created = 0;
  let otaSeq = 1000;

  async function make(opts: {
    checkIn: DateOnly;
    nights: number;
    source: 'WEBSITE' | 'ADMIN' | 'OTA';
    rooms?: number;
    status?: 'PENDING' | 'CONFIRMED';
    userId?: string;
    silent?: boolean;
  }) {
    // Roughly in proportion to the rooms: four Valley View, two Table Top.
    const category = random() < 0.65 ? categories[0] : categories[1];
    const roomsCount = opts.rooms ?? (random() < 0.85 ? 1 : 2);
    const channel: ChannelCode = opts.source === 'OTA' ? pick(otaChannels) : 'DIRECT';
    try {
      const booking = await createBooking(
        {
          source: opts.source,
          channel,
          createdVia: opts.source === 'WEBSITE' ? 'GUEST' : 'STAFF',
          checkIn: opts.checkIn,
          checkOut: addDays(opts.checkIn, opts.nights),
          lines: Array.from({ length: roomsCount }, () => ({ categoryId: category.id, adults: random() < 0.8 ? 2 : 1, children: random() < 0.2 ? 1 : 0 })),
          guest: guest(),
          userId: opts.userId,
          status: opts.status ?? 'CONFIRMED',
          preferredPaymentMethod: pick<PaymentMethod>(['CASH', 'UPI', 'UPI']),
          channelRef: opts.source === 'OTA' ? { otaReservationId: `${channel.slice(0, 3)}-${otaSeq++}` } : undefined,
          otaCommission: opts.source === 'OTA' ? { amount: 0, percent: pick([15, 18, 20]) } : null,
          manualDiscount: opts.source === 'ADMIN' && random() < 0.25 ? { kind: 'AMOUNT', value: pick([50000, 100000, 150000]), reason: pick(['Repeat guest', 'Corporate rate', 'Festival discount']) } : null,
          allowPastDates: true,
          silent: opts.silent ?? true,
        },
        staff,
      );
      created++;
      return booking;
    } catch (err) {
      if ((err as { code?: string }).code === 'ROOM_NOT_AVAILABLE') return null;
      throw err;
    }
  }

  async function pay(bookingId: string, method: PaymentMethod, amount: number, paidAt: DateOnly, stage?: 'ADVANCE' | 'FINAL') {
    if (amount <= 0) return;
    await recordPayment(
      bookingId,
      { method, amount, paidAt: paidAt > today ? today : paidAt, stage, reference: method === 'CASH' ? null : `UTR${between(100000000, 999999999)}${between(100, 999)}` },
      staff,
    );
  }

  // The demo guest account: one past stay and one upcoming booking with a UPI payment awaiting verification.
  // Created first so the other bookings can't fill a six-room property on those dates.
  const mine = await make({ checkIn: addDays(today, 21), nights: 2, source: 'WEBSITE', userId: String(guestUser._id), silent: false });
  if (mine) {
    await Booking.updateOne({ _id: mine._id }, { $set: { 'guest.name': guestUser.name, 'guest.email': guestUser.email, 'guest.phone': guestUser.phone } });
    await submitGuestUpiPayment(String(mine._id), { amount: Math.round(mine.pricing.grandTotal / 200) * 100, reference: `UTR${between(100000000, 999999999)}777` }, { type: 'GUEST', name: guestUser.name, userId: String(guestUser._id) });
  }
  const minePast = await make({ checkIn: addDays(today, -40), nights: 2, source: 'WEBSITE', userId: String(guestUser._id) });
  if (minePast) {
    await pay(String(minePast._id), 'UPI', minePast.pricing.grandTotal, addDays(minePast.checkIn, -5), 'ADVANCE');
    await Booking.updateOne({ _id: minePast._id }, { $set: { status: 'CHECKED_OUT', 'guest.name': guestUser.name, 'guest.email': guestUser.email, 'guest.phone': guestUser.phone } });
  }

  // Completed stays over the last ~90 days.
  for (let d = -90; d <= -3; d += between(1, 2)) {
    for (let k = 0; k < between(1, 2); k++) {
      const nights = between(1, 4);
      if (d + nights > -1) continue;
      const source = pick(['WEBSITE', 'WEBSITE', 'ADMIN', 'OTA', 'OTA'] as const);
      const b = await make({ checkIn: addDays(today, d), nights, source });
      if (!b) continue;
      const roll = random();
      if (roll < 0.08) {
        await cancelBooking(String(b._id), { reason: pick(['Change of plans', 'Medical emergency', 'Work commitment']), feePercent: pick([0, 50]) }, staff);
        continue;
      }
      if (roll < 0.1) {
        await transitionStatus(String(b._id), 'no-show', staff);
        continue;
      }
      const total = b.pricing.grandTotal;
      if (source !== 'OTA' || random() < 0.4) {
        const advance = random() < 0.7 ? Math.round((total * pick([0.25, 0.3, 0.5])) / 100) * 100 : 0;
        await pay(String(b._id), 'UPI', advance, addDays(b.checkIn, -between(2, 10)), 'ADVANCE');
        const remaining = total - advance - (random() < 0.1 ? 100000 : 0);
        const method = pick<PaymentMethod>(['CASH', 'CASH', 'UPI']);
        await pay(String(b._id), method, remaining, b.checkOut, 'FINAL');
      } else {
        // Prepaid OTA booking: the OTA remits the net amount to the bank.
        await pay(String(b._id), 'BANK_TRANSFER', total - (b.otaCommission?.amount ?? 0), addDays(b.checkOut, 7), 'FINAL');
      }
      await Booking.updateOne({ _id: b._id }, { $set: { status: 'CHECKED_OUT', checkedInAt: new Date(`${b.checkIn}T08:30:00Z`), checkedOutAt: new Date(`${b.checkOut}T05:30:00Z`) } });
    }
  }

  // Guests in house now (checked in), plus today's arrival and a departure, leaving rooms free tonight.
  for (let i = 0; i < 2; i++) {
    const b = await make({ checkIn: addDays(today, -between(0, 2)), nights: between(3, 5), source: pick(['WEBSITE', 'ADMIN', 'OTA'] as const) });
    if (!b) continue;
    await pay(String(b._id), 'UPI', Math.round(b.pricing.grandTotal / 200) * 100, addDays(b.checkIn, -3), 'ADVANCE');
    await transitionStatus(String(b._id), 'check-in', staff);
  }
  const departing = await make({ checkIn: addDays(today, -2), nights: 2, source: 'ADMIN' });
  if (departing) {
    await pay(String(departing._id), 'UPI', Math.round(departing.pricing.grandTotal / 200) * 100, addDays(departing.checkIn, -4), 'ADVANCE');
    await Booking.updateOne({ _id: departing._id }, { $set: { status: 'CHECKED_IN', checkedInAt: new Date() } });
  }
  await make({ checkIn: today, nights: between(1, 3), source: pick(['WEBSITE', 'OTA'] as const), silent: false });

  // Upcoming reservations over the next two months.
  for (let d = 1; d <= 60; d += between(1, 3)) {
    const source = pick(['WEBSITE', 'WEBSITE', 'ADMIN', 'OTA', 'OTA'] as const);
    const b = await make({ checkIn: addDays(today, d), nights: between(1, 4), source, status: source === 'WEBSITE' && random() < 0.2 ? 'PENDING' : 'CONFIRMED', silent: d > 10 });
    if (!b) continue;
    if (source !== 'OTA' && random() < 0.55) await pay(String(b._id), 'UPI', Math.round((b.pricing.grandTotal * 0.3) / 100) * 100, today, 'ADVANCE');
  }

  // A pending guest cancellation request and an OTA booking without a room assigned.
  const toCancel = await make({ checkIn: addDays(today, 14), nights: 2, source: 'WEBSITE' });
  if (toCancel) await requestCancellation(String(toCancel._id), 'Our travel dates have changed', { type: 'GUEST', name: toCancel.guest.name });
  const unassigned = await make({ checkIn: addDays(today, 5), nights: 2, source: 'OTA' });
  if (unassigned) await assignRoom(String(unassigned._id), String(unassigned.rooms[0]._id), { roomId: null }, staff);

  // Maintenance block on one room.
  await createBlock({ roomId: categories[0].roomIds[3], startDate: addDays(today, 3), endDate: addDays(today, 6), reason: 'MAINTENANCE', note: 'Bathroom re-tiling' }, staff).catch(() => undefined);

  await drainInlineJobs();
  logger.info({ bookings: created }, 'seed complete');
  // eslint-disable-next-line no-console
  console.log(`
Seed complete: ${created} bookings, ${categories.reduce((s, c) => s + c.roomIds.length, 0)} rooms.

  Admin dashboard   ${env.ADMIN_URL}
    Administrator   ${env.SEED_ADMIN_EMAIL} / ${env.SEED_ADMIN_PASSWORD}
    Receptionist    frontdesk@hotel.local / FrontDesk!2026
    Accountant      accounts@hotel.local / Accounts!2026
  Guest website     ${env.WEB_URL}
    Guest account   guest@example.com / Guest!2026
  API docs          ${env.API_PUBLIC_URL}/api/docs
  Generic API webhook secret (shown once): ${relay.generatedSecret}
`);
  await disconnectMongo();
  process.exit(0);
}

main().catch(async (err) => {
  logger.fatal({ err }, 'seed failed');
  // eslint-disable-next-line no-console
  console.error(err);
  await disconnectMongo().catch(() => undefined);
  process.exit(1);
});
