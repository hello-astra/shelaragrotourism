import { afterEach, describe, expect, it } from 'vitest';
import { addDays, dayOfWeek } from '@hms/shared';
import { Coupon, Promotion, RateRule } from '@/modules/pricing/pricing.models';
import { buildQuote } from '@/modules/pricing/pricing.service';
import { DEFAULT_SETTINGS } from '@/modules/settings/settings.defaults';
import { updateSettingsSection } from '@/modules/settings/settings.service';
import { ADMIN, adminBooking, day, seedCategory } from './helpers';

function nextWeekday(from: string, weekday: number): string {
  let d = from;
  while (dayOfWeek(d) !== weekday) d = addDays(d, 1);
  return d;
}

afterEach(async () => {
  await RateRule.deleteMany({});
  await Promotion.deleteMany({});
  await updateSettingsSection('tax', DEFAULT_SETTINGS.tax, ADMIN);
  await updateSettingsSection('booking', DEFAULT_SETTINGS.booking, ADMIN);
});

const quote = (categoryId: string, checkIn: string, checkOut: string, extra: Partial<Parameters<typeof buildQuote>[0]> = {}) =>
  buildQuote({ checkIn, checkOut, lines: [{ categoryId, adults: 2, children: 0 }], channel: 'WEBSITE', ...extra });

describe('rate resolution', () => {
  it('uses the weekend price on weekend nights', async () => {
    const { categoryId } = await seedCategory({ basePrice: 400000, weekendPrice: 550000 });
    const thursday = nextWeekday(day(10), 4);
    const q = await quote(categoryId, thursday, addDays(thursday, 3)); // Thu, Fri, Sat nights
    expect(q.lines[0].nightly.map((n) => n.rate)).toEqual([400000, 550000, 550000]);
    expect(q.grandTotal).toBe(1500000);
  });

  it('applies seasonal → date override → length-of-stay → channel markup in order', async () => {
    const { categoryId } = await seedCategory({ basePrice: 400000 });
    const start = day(30);
    await RateRule.create({ name: 'Peak season', type: 'SEASONAL', categoryIds: [], startDate: start, endDate: addDays(start, 10), adjustment: { kind: 'PERCENT', value: 25 } });
    await RateRule.create({ name: 'Festival night', type: 'DATE_OVERRIDE', categoryIds: [categoryId], startDate: addDays(start, 1), endDate: addDays(start, 1), adjustment: { kind: 'SET', value: 900000 } });
    const q = await quote(categoryId, start, addDays(start, 2));
    expect(q.lines[0].nightly.map((n) => n.rate)).toEqual([500000, 900000]);

    await RateRule.create({ name: 'Stay 3, save 10%', type: 'LENGTH_OF_STAY', categoryIds: [], conditions: { minNights: 3 }, adjustment: { kind: 'PERCENT', value: -10 } });
    const long = await quote(categoryId, start, addDays(start, 3));
    expect(long.lines[0].nightly.map((n) => n.rate)).toEqual([450000, 810000, 450000]);

    const ota = await buildQuote({ checkIn: start, checkOut: addDays(start, 1), lines: [{ categoryId, adults: 2, children: 0 }], channel: 'OTA', rateAdjustmentPercent: 15 });
    expect(ota.lines[0].nightly[0].rate).toBe(575000);
  });

  it('raises prices when occupancy crosses a threshold', async () => {
    const { categoryId } = await seedCategory({ rooms: 2, basePrice: 400000 });
    await RateRule.create({ name: 'Last rooms', type: 'OCCUPANCY', conditions: { minOccupancyPct: 50 }, adjustment: { kind: 'PERCENT', value: 20 } });
    expect((await quote(categoryId, day(60), day(61))).grandTotal).toBe(400000);
    await adminBooking(categoryId, day(60), day(61));
    expect((await quote(categoryId, day(60), day(61))).grandTotal).toBe(480000);
  });

  it('charges extra adults and children beyond base occupancy', async () => {
    const { categoryId } = await seedCategory({ basePrice: 400000 });
    const q = await buildQuote({ checkIn: day(70), checkOut: day(72), lines: [{ categoryId, adults: 3, children: 1 }], channel: 'WEBSITE' });
    expect(q.extraGuestCharges).toBe(2 * (100000 + 50000));
    await expect(buildQuote({ checkIn: day(70), checkOut: day(72), lines: [{ categoryId, adults: 4, children: 1 }], channel: 'WEBSITE' })).rejects.toMatchObject({
      code: 'OCCUPANCY_EXCEEDED',
    });
  });

  it('adds GST by nightly slab when taxes are enabled', async () => {
    const { categoryId } = await seedCategory({ basePrice: 500000 });
    await updateSettingsSection('tax', { enabled: true }, ADMIN);
    const q = await quote(categoryId, day(75), day(77));
    expect(q.taxes).toEqual([{ label: 'GST', ratePercent: 5, amount: 50000 }]);
    expect(q.grandTotal).toBe(1050000);
  });
});

describe('promotions and coupons', () => {
  it('applies the best promotion, and a better coupon replaces it unless stacking is allowed', async () => {
    const { categoryId } = await seedCategory({ basePrice: 500000 });
    await Promotion.create({ name: 'Early bird', slug: 'early-bird', discount: { kind: 'PERCENT', value: 10 }, channels: ['WEBSITE'] });
    await Coupon.create({ code: 'WELCOME20', discount: { kind: 'PERCENT', value: 20, maxAmount: 150000 }, channels: ['WEBSITE'] });
    const promoOnly = await quote(categoryId, day(80), day(82));
    expect(promoOnly.discounts).toEqual([{ type: 'PROMOTION', label: 'Early bird', amount: 100000 }]);

    const withCoupon = await quote(categoryId, day(80), day(82), { couponCode: 'welcome20' });
    expect(withCoupon.coupon).toMatchObject({ applied: true });
    expect(withCoupon.discountTotal).toBe(150000); // 20% capped at ₹1,500

    await updateSettingsSection('booking', { allowCouponWithPromotion: true }, ADMIN);
    const stacked = await quote(categoryId, day(80), day(82), { couponCode: 'WELCOME20' });
    expect(stacked.discountTotal).toBe(250000);

    const invalid = await quote(categoryId, day(80), day(82), { couponCode: 'NOPE' });
    expect(invalid.coupon).toMatchObject({ applied: false });
  });

  it('enforces coupon usage limits atomically under concurrency', async () => {
    const { categoryId } = await seedCategory({ rooms: 6, basePrice: 300000 });
    await Coupon.create({ code: 'FIRST2', discount: { kind: 'AMOUNT', value: 50000 }, channels: ['ADMIN'], usageLimit: 2 });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        adminBooking(categoryId, day(90), day(91), { couponCode: 'FIRST2', guest: { name: `Guest ${i}`, phone: `98000000${10 + i}` } }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason.code === 'COUPON_EXHAUSTED')).toBe(true);
    expect((await Coupon.findOne({ code: 'FIRST2' }).lean())?.usedCount).toBe(2);
  });
});
