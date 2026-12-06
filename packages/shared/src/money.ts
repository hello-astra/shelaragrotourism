/**
 * Money helpers. All amounts are integers in minor units (paise for INR).
 */

export type Minor = number;

/** Rupees (may have up to 2 decimals) → paise. */
export function toMinor(major: number | string): Minor {
  const n = typeof major === 'string' ? Number(major.replace(/[,\s₹]/g, '')) : major;
  if (!Number.isFinite(n)) throw new RangeError(`Invalid amount '${major}'`);
  return Math.round(n * 100);
}

/** Paise → rupees as a number (for charts / spreadsheets). */
export function toMajor(minor: Minor): number {
  return Math.round(minor) / 100;
}

/** Percentage of an amount, rounded to the nearest paisa. */
export function percentOf(amount: Minor, percent: number): Minor {
  return Math.round((amount * percent) / 100);
}

/** Round to the nearest whole rupee. */
export function roundToRupee(minor: Minor): Minor {
  return Math.round(minor / 100) * 100;
}

/**
 * UPI advance a website "pay at hotel" booking must pay to be confirmed: `cashAdvanceBelow` when the
 * booking total is up to `cashAdvanceThreshold`, `cashAdvanceAbove` when it is more; never more than the total.
 */
export function cashAdvanceAmount(total: Minor, rule: { cashAdvanceThreshold: Minor; cashAdvanceBelow: Minor; cashAdvanceAbove: Minor }): Minor {
  if (total <= 0) return 0;
  const amount = total > rule.cashAdvanceThreshold ? rule.cashAdvanceAbove : rule.cashAdvanceBelow;
  return Math.min(total, Math.max(0, amount));
}

export function sumMinor(values: Iterable<Minor>): Minor {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

/**
 * Split `total` across `weights` so the parts are integers and add up exactly
 * to `total` (largest-remainder method). Used to allocate booking-level discounts
 * to nights/lines without losing paise.
 */
export function allocateProportionally(total: Minor, weights: Minor[]): Minor[] {
  const weightSum = sumMinor(weights);
  if (weightSum === 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map((w) => (total * w) / weightSum);
  const floored = raw.map((r) => Math.floor(r));
  let remainder = total - sumMinor(floored);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floored[i] += 1;
    remainder -= 1;
  }
  return floored;
}

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const inrFormatterExact = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₹4,500 (drops ".00"); pass exact=true for ₹4,500.00. */
export function formatMoney(minor: Minor | null | undefined, opts: { exact?: boolean } = {}): string {
  if (minor == null || !Number.isFinite(minor)) return '—';
  const major = toMajor(minor);
  if (opts.exact) return inrFormatterExact.format(major);
  return Number.isInteger(major) ? inrFormatter.format(major) : inrFormatterExact.format(major);
}

/** Compact form for charts and KPI tiles: ₹1.2L, ₹3.4Cr. */
export function formatMoneyCompact(minor: Minor): string {
  const major = toMajor(minor);
  const abs = Math.abs(major);
  if (abs >= 1e7) return `₹${(major / 1e7).toFixed(2).replace(/\.?0+$/, '')}Cr`;
  if (abs >= 1e5) return `₹${(major / 1e5).toFixed(2).replace(/\.?0+$/, '')}L`;
  if (abs >= 1e3) return `₹${(major / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return `₹${major.toFixed(0)}`;
}
