import { describe, expect, it } from 'vitest';
import {
  addDays,
  allocateProportionally,
  cashAdvanceAmount,
  dateInTimeZone,
  dayOfWeek,
  diffDays,
  eachNight,
  formatMoney,
  formatMoneyCompact,
  hasAnyPermission,
  hasPermission,
  isDateOnly,
  percentOf,
  startOfNextMonth,
  toMajor,
  toMinor,
} from './index';

describe('pay-at-hotel advance', () => {
  const rule = { cashAdvanceThreshold: 400000, cashAdvanceBelow: 150000, cashAdvanceAbove: 200000 };
  it('charges the lower advance up to the threshold and the higher one above it', () => {
    expect(cashAdvanceAmount(399900, rule)).toBe(150000);
    expect(cashAdvanceAmount(400000, rule)).toBe(150000);
    expect(cashAdvanceAmount(400100, rule)).toBe(200000);
    expect(cashAdvanceAmount(1250000, rule)).toBe(200000);
  });
  it('never asks for more than the booking total', () => {
    expect(cashAdvanceAmount(120000, rule)).toBe(120000);
    expect(cashAdvanceAmount(0, rule)).toBe(0);
  });
});

describe('date-only helpers', () => {
  it('validates real calendar dates only', () => {
    expect(isDateOnly('2026-02-28')).toBe(true);
    expect(isDateOnly('2026-02-29')).toBe(false);
    expect(isDateOnly('2028-02-29')).toBe(true);
    expect(isDateOnly('2026-13-01')).toBe(false);
    expect(isDateOnly('26-01-01')).toBe(false);
  });

  it('counts nights as check-in inclusive, check-out exclusive', () => {
    expect(eachNight('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
    expect(diffDays('2026-12-30', '2027-01-02')).toBe(3);
    expect(eachNight('2026-05-01', '2026-05-01')).toEqual([]);
  });

  it('does arithmetic across month, year and DST-free boundaries', () => {
    expect(addDays('2026-03-31', 1)).toBe('2026-04-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(startOfNextMonth('2026-12-15')).toBe('2027-01-01');
    expect(dayOfWeek('2026-11-20')).toBe(5); // a Friday
  });

  it('resolves the hotel calendar date in its own time zone', () => {
    // 20:00 UTC on 19 Nov is already 20 Nov in India (UTC+5:30).
    const instant = new Date('2026-11-19T20:00:00Z');
    expect(dateInTimeZone(instant, 'Asia/Kolkata')).toBe('2026-11-20');
    expect(dateInTimeZone(instant, 'UTC')).toBe('2026-11-19');
  });
});

describe('money helpers', () => {
  it('converts rupees to paise without floating-point drift', () => {
    expect(toMinor(4500)).toBe(450000);
    expect(toMinor('1,234.56')).toBe(123456);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMajor(123456)).toBe(1234.56);
    expect(percentOf(333333, 18)).toBe(60000);
  });

  it('allocates a total exactly across weights (largest remainder)', () => {
    const parts = allocateProportionally(100000, [1, 1, 1]);
    expect(parts.reduce((s, p) => s + p, 0)).toBe(100000);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
    const skewed = allocateProportionally(1001, [300000, 520000, 0]);
    expect(skewed.reduce((s, p) => s + p, 0)).toBe(1001);
    expect(skewed[2]).toBe(0);
    expect(allocateProportionally(500, [0, 0])).toEqual([500, 0]);
  });

  it('formats Indian rupees', () => {
    expect(formatMoney(450000)).toBe('₹4,500');
    expect(formatMoney(123456)).toBe('₹1,234.56');
    expect(formatMoney(12345678900)).toBe('₹12,34,56,789');
    expect(formatMoneyCompact(25000000)).toBe('₹2.5L');
    expect(formatMoney(null)).toBe('—');
  });
});

describe('permissions', () => {
  it('treats * as every permission and checks all-of / any-of', () => {
    expect(hasPermission(['*'], 'finance:read')).toBe(true);
    expect(hasPermission(['bookings:read'], ['bookings:read', 'bookings:update'])).toBe(false);
    expect(hasAnyPermission(['bookings:read'], ['finance:read', 'bookings:read'])).toBe(true);
    expect(hasAnyPermission([], ['finance:read'])).toBe(false);
  });
});
