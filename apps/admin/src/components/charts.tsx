import { formatMoney, formatMoneyCompact } from '@hms/shared';
import type { ReactNode } from 'react';

export const CHART_COLORS = {
  indigo: '#4f46e5',
  indigoLight: '#a5b4fc',
  emerald: '#059669',
  amber: '#d97706',
  sky: '#0284c7',
  rose: '#e11d48',
  violet: '#7c3aed',
  slate: '#94a3b8',
};

export const SERIES = [CHART_COLORS.indigo, CHART_COLORS.emerald, CHART_COLORS.amber, CHART_COLORS.violet, CHART_COLORS.sky, CHART_COLORS.rose, CHART_COLORS.slate];

export const moneyTick = (v: number) => formatMoneyCompact(v);
export const moneyTooltip = (v: unknown) => formatMoney(Number(v));

export const axisProps = {
  tick: { fontSize: 11, fill: '#64748b' },
  tickLine: false,
  axisLine: { stroke: '#e2e8f0' },
} as const;

export const gridProps = { stroke: '#f1f5f9', vertical: false } as const;

export const tooltipProps = {
  contentStyle: { borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12, boxShadow: '0 4px 12px rgba(15,23,42,0.08)' },
  labelStyle: { fontWeight: 600, color: '#0f172a' },
} as const;

export function ChartFrame({ height = 260, children, empty }: { height?: number; children: ReactNode; empty?: boolean }) {
  if (empty) return <div className="flex items-center justify-center text-sm text-slate-500" style={{ height }}>No data for this period</div>;
  return <div style={{ height }}>{children}</div>;
}
