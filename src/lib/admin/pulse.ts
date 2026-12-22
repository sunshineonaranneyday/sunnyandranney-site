/**
 * Pure formatting, date-range, chart normalization, and summary helpers shared
 * by Today's Store Pulse, the Store Reports hub, and Command Palette deduplication.
 */
import { money } from '../books.ts';
import { STORE_TIME_ZONE } from '../time-clock/hours.mjs';

export { money, STORE_TIME_ZONE };

export type PulsePreset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'last_month';

export interface PresetRange {
  from: string;
  to: string;
  label: string;
  isPartial: boolean;
  comparisonLabel: string | null;
}

export function shiftIsoDay(isoDay: string, offsetDays: number): string {
  const d = new Date(`${isoDay}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export function todayInStore(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function rangeForPreset(preset: string, today: string): PresetRange {
  if (preset === 'yesterday') {
    const y = shiftIsoDay(today, -1);
    return { from: y, to: y, label: 'Yesterday', isPartial: false, comparisonLabel: 'vs prior day' };
  }
  if (preset === '7d') {
    return { from: shiftIsoDay(today, -6), to: today, label: 'Last 7 days', isPartial: false, comparisonLabel: 'vs prior 7 days' };
  }
  if (preset === '30d') {
    return { from: shiftIsoDay(today, -29), to: today, label: 'Last 30 days', isPartial: false, comparisonLabel: 'vs prior 30 days' };
  }
  if (preset === 'month') {
    return { from: `${today.slice(0, 7)}-01`, to: today, label: 'Month to date', isPartial: true, comparisonLabel: null };
  }
  if (preset === 'last_month') {
    const [y, m] = today.slice(0, 7).split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 2, 1));
    const end = new Date(Date.UTC(y, m - 1, 0));
    return {
      from: start.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10),
      label: 'Last month',
      isPartial: false,
      comparisonLabel: 'vs prior month',
    };
  }
  return { from: today, to: today, label: 'Today', isPartial: true, comparisonLabel: null };
}

export function formatNiceDay(isoDay: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDay}T12:00:00Z`));
}

export function formatNiceRange(from: string, to: string): string {
  if (from === to) return formatNiceDay(from);
  const startYear = from.slice(0, 4);
  const endYear = to.slice(0, 4);
  if (startYear === endYear) {
    const startShort = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${from}T12:00:00Z`));
    return `${startShort} to ${formatNiceDay(to)}`;
  }
  return `${formatNiceDay(from)} to ${formatNiceDay(to)}`;
}

export interface SalesDelta {
  pct: number;
  direction: 'up' | 'down';
  text: string;
}

/**
 * Period-over-period delta badge. Suppressed on partial periods (Today, Month to date)
 * where comparing a partial morning against a full prior day looks like a false drop.
 */
export function computeSalesDelta(
  netSalesCents: number,
  previousNetSalesCents: number | null | undefined,
  range: Pick<PresetRange, 'isPartial' | 'comparisonLabel'>,
): SalesDelta | null {
  if (range.isPartial || !range.comparisonLabel) return null;
  if (typeof previousNetSalesCents !== 'number' || previousNetSalesCents <= 0) return null;
  const pct = ((netSalesCents - previousNetSalesCents) / previousNetSalesCents) * 100;
  const direction: 'up' | 'down' = pct >= 0 ? 'up' : 'down';
  const sign = pct >= 0 ? '↗ +' : '↘ ';
  return { pct, direction, text: `${sign}${pct.toFixed(1)}% ${range.comparisonLabel}` };
}

export interface MarginNote {
  text: string;
  href: string;
  lowCoverage: boolean;
}

export function marginSummary(
  netSalesCents: number,
  grossProfitCents: number,
  costCoverage: number | null | undefined,
  target = 0.95,
): MarginNote {
  if (netSalesCents <= 0) {
    return { text: 'No net sales yet', href: '/admin/sales-tax/books/reports/#margin', lowCoverage: false };
  }
  if (typeof costCoverage === 'number' && costCoverage < target) {
    return {
      text: `Cost known on ${Math.round(costCoverage * 100)}% of sales · match costs`,
      href: '/admin/buying/costs/',
      lowCoverage: true,
    };
  }
  const marginPct = ((grossProfitCents / netSalesCents) * 100).toFixed(1);
  return { text: `${marginPct}% margin`, href: '/admin/sales-tax/books/reports/#margin', lowCoverage: false };
}

export interface DrawersNote {
  value: string;
  note: string;
  alert: boolean;
}

export function formatTolerance(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  if (abs % 100 === 0) return `$${abs / 100}`;
  return money(abs);
}

export function drawersSummary(
  openShifts: Array<{ device_name: string }> | undefined,
  recentClosures: Array<{ device_name: string; over_tolerance: boolean }> | undefined,
  toleranceCents = 200,
): DrawersNote {
  const openCount = openShifts?.length ?? 0;
  const closures = recentClosures ?? [];
  const flagged = closures.filter((c) => c.over_tolerance);
  if (flagged.length > 0) {
    const tol = formatTolerance(toleranceCents);
    return {
      value: `${flagged.length} off`,
      note: `${flagged[0].device_name} outside ${tol} tolerance (recent closes)`,
      alert: true,
    };
  }
  if (openCount > 0) {
    return {
      value: `${openCount} open`,
      note: closures.length > 0 ? 'Recent closes within tolerance' : 'Register shift active',
      alert: false,
    };
  }
  return {
    value: '0 open',
    note: closures.length > 0 ? 'Recent closes within tolerance' : 'No open register shifts',
    alert: false,
  };
}

export interface RawSeriesPoint {
  label: string;
  net_sales_cents: number;
  orders: number;
}

export interface ChartBarPoint {
  label: string;
  netSalesCents: number;
  orders: number;
  heightPx: number;
  isZero: boolean;
  isNegative: boolean;
  showLabel: boolean;
}

/**
 * Normalizes every point Medusa sends without ever dropping days.
 * Zero-dollar buckets draw as a flat baseline (2px); negative days scale proportionally
 * with an `isNegative` flag; long ranges thin X-axis labels cleanly while keeping every bar.
 */
export function normalizeSeries(series: RawSeriesPoint[], maxHeightPx = 88): {
  bars: ChartBarPoint[];
  ariaSummary: string;
} {
  if (series.length === 0) {
    return { bars: [], ariaSummary: 'No sales recorded yet in this range.' };
  }
  const peak = Math.max(1, ...series.map((p) => Math.abs(p.net_sales_cents)));
  const maxLabels = 8;
  const step = series.length > maxLabels ? Math.ceil((series.length - 1) / (maxLabels - 1)) : 1;

  const bars: ChartBarPoint[] = series.map((pt, idx) => {
    const isZero = pt.net_sales_cents === 0;
    const isNegative = pt.net_sales_cents < 0;
    const heightPx = isZero
      ? 2
      : Math.max(8, Math.round((Math.abs(pt.net_sales_cents) / peak) * maxHeightPx));
    const showLabel = step === 1 || idx === 0 || idx === series.length - 1 || idx % step === 0;
    return {
      label: pt.label,
      netSalesCents: pt.net_sales_cents,
      orders: pt.orders,
      heightPx,
      isZero,
      isNegative,
      showLabel,
    };
  });

  const totalCents = series.reduce((sum, p) => sum + p.net_sales_cents, 0);
  const totalOrders = series.reduce((sum, p) => sum + p.orders, 0);
  const best = series.reduce((top, p) => (p.net_sales_cents > top.net_sales_cents ? p : top), series[0]);
  const ariaSummary = `${series.length} ${series.length === 1 ? 'period' : 'periods'}, total ${money(totalCents)} across ${totalOrders} ${totalOrders === 1 ? 'order' : 'orders'}. Highest: ${best.label} at ${money(best.net_sales_cents)}.`;
  return { bars, ariaSummary };
}

export interface OpsInboxCard {
  title: string;
  detail: string;
  actionLabel: string;
  href: string;
}

export function opsInboxSummary(openCases: number, stuckCount: number): OpsInboxCard | null {
  if (openCases <= 0 && stuckCount <= 0) return null;
  if (openCases > 0 && stuckCount > 0) {
    return {
      title: `${openCases} open ledger ${openCases === 1 ? 'case' : 'cases'} and ${stuckCount} stuck register ${stuckCount === 1 ? 'event' : 'events'}`,
      detail: 'Resolve open ledger exceptions and retry offline register syncs.',
      actionLabel: 'Review cases',
      href: '/admin/sales-tax/books/cases/',
    };
  }
  if (openCases > 0) {
    return {
      title: openCases === 1 ? '1 open ledger case needs review' : `${openCases} open ledger cases need review`,
      detail: 'Check oversells, count variances, or bounced checks in Books.',
      actionLabel: 'Review cases',
      href: '/admin/sales-tax/books/cases/',
    };
  }
  return {
    title: stuckCount === 1 ? '1 register event is waiting to sync' : `${stuckCount} register events are waiting to sync`,
    detail: 'Retry pending or failed offline register events so sales post to the ledger.',
    actionLabel: 'Review stuck sales',
    href: '/admin/sales-tax/books/cases/?tab=stuck',
  };
}

export function dedupeByHref<T extends { href: string }>(primary: T[], secondary: T[]): T[] {
  const norm = (href: string) => {
    try {
      return new URL(href, 'https://admin.local').pathname.replace(/\/+$/, '') || '/';
    } catch {
      return href;
    }
  };
  const seen = new Set(primary.map((item) => norm(item.href)));
  return secondary.filter((item) => {
    const key = norm(item.href);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface RawMedusaSalesReport {
  cost_coverage_target?: number;
  sales: {
    orders: number;
    gross_cents: number;
    discount_cents: number;
    discount_share: number;
    returns_cents: number;
    net_sales_cents: number;
    tax_cents: number;
    cogs_cents: number;
    gross_profit_cents: number;
    cost_coverage: number;
    donations?: {
      gifts?: number;
      gifts_cents?: number;
      round_ups?: number;
      round_ups_cents?: number;
      total_cents?: number;
    };
  };
  tenders?: Array<{ type: string; cents: number }>;
  by_staff?: Array<{ staff: string; name?: string; orders: number; net_cents?: number; discount_cents?: number }>;
  discounts?: {
    by_reason?: Array<{ name?: string; display_name?: string; lines?: number; discount_cents?: number }>;
    by_staff?: Array<{ name?: string; display_name?: string; lines?: number; discount_cents?: number }>;
    by_approver?: Array<{ name?: string; display_name?: string; lines?: number; discount_cents?: number }>;
  };
  margin_by_vendor?: Array<{
    name?: string;
    net_cents?: number;
    costed_net_cents?: number;
    cogs_cents?: number;
    margin_cents?: number;
    margin?: number | null;
  }>;
  margin_by_category?: Array<{
    name?: string;
    net_cents?: number;
    costed_net_cents?: number;
    cogs_cents?: number;
    margin_cents?: number;
    margin?: number | null;
  }>;
  giving?: {
    given_cents?: number;
    round_ups?: number;
    round_ups_cents?: number;
    gifts?: number;
    gifts_cents?: number;
    reader_yes_rate?: number | null;
    by_cashier?: Array<{
      staff_id?: string;
      name?: string;
      round_ups?: number;
      round_ups_cents?: number;
      gifts?: number;
      gifts_cents?: number;
    }>;
  };
}

export interface NormalizedMarginRow {
  name: string;
  netCents: number;
  cogsCents: number;
  marginCents: number;
  margin: number | null;
}

export interface NormalizedDiscountRow {
  id: string;
  displayName: string;
  lines: number;
  discountCents: number;
}

export interface NormalizedSalesReport {
  costCoverageTarget: number;
  sales: RawMedusaSalesReport['sales'];
  donationsTotalCents: number;
  donationsRoundUps: number;
  donationsGifts: number;
  tenders: Array<{ type: string; cents: number }>;
  byStaff: Array<{ staff: string; name: string; orders: number; netCents: number }>;
  discounts: {
    by_reason: NormalizedDiscountRow[];
    by_staff: NormalizedDiscountRow[];
    by_approver: NormalizedDiscountRow[];
  };
  marginByVendor: NormalizedMarginRow[];
  marginByCategory: NormalizedMarginRow[];
  giving: {
    givenCents: number;
    roundUps: number;
    roundUpsCents: number;
    gifts: number;
    giftsCents: number;
    readerYesRate: number | null;
    byCashier: Array<{ staffId: string; name: string; count: number; totalCents: number }>;
  };
}

const finite = (n: unknown, fallback = 0): number => (typeof n === 'number' && Number.isFinite(n) ? n : fallback);

/**
 * Normalizes Medusa's `GET /admin/reports/sales` payload into safe, NaN-free view rows
 * for `/admin/sales-tax/books/reports/`.
 */
export function normalizeSalesReport(raw: RawMedusaSalesReport): NormalizedSalesReport {
  const numMargin = (rows: RawMedusaSalesReport['margin_by_vendor']): NormalizedMarginRow[] =>
    (rows ?? []).map((r) => ({
      name: r.name || 'Uncategorized',
      netCents: finite(r.net_cents),
      cogsCents: finite(r.cogs_cents),
      marginCents: finite(r.margin_cents),
      margin: typeof r.margin === 'number' && Number.isFinite(r.margin) ? r.margin : null,
    }));

  const numDisc = (rows: Array<{ name?: string; display_name?: string; lines?: number; discount_cents?: number }> | undefined): NormalizedDiscountRow[] =>
    (rows ?? [])
      .map((r) => ({
        id: r.name ?? '',
        displayName: r.display_name || r.name || 'No reason',
        lines: finite(r.lines),
        discountCents: finite(r.discount_cents),
      }))
      .filter((r) => r.discountCents > 0);

  const g = raw.giving ?? {};
  const givenCents = finite(g.given_cents, finite(g.gifts_cents) + finite(g.round_ups_cents));
  const donations = raw.sales?.donations;

  return {
    costCoverageTarget: finite(raw.cost_coverage_target, 0.95),
    sales: raw.sales,
    donationsTotalCents: finite(donations?.total_cents, givenCents),
    donationsRoundUps: finite(donations?.round_ups, finite(g.round_ups)),
    donationsGifts: finite(donations?.gifts, finite(g.gifts)),
    tenders: (raw.tenders ?? []).map((t) => ({ type: t.type, cents: finite(t.cents) })),
    byStaff: (raw.by_staff ?? []).map((r) => ({
      staff: r.staff,
      name: r.name || r.staff,
      orders: finite(r.orders),
      netCents: finite(r.net_cents),
    })),
    discounts: {
      by_reason: numDisc(raw.discounts?.by_reason),
      by_staff: numDisc(raw.discounts?.by_staff),
      by_approver: numDisc(raw.discounts?.by_approver),
    },
    marginByVendor: numMargin(raw.margin_by_vendor),
    marginByCategory: numMargin(raw.margin_by_category),
    giving: {
      givenCents,
      roundUps: finite(g.round_ups),
      roundUpsCents: finite(g.round_ups_cents),
      gifts: finite(g.gifts),
      giftsCents: finite(g.gifts_cents),
      readerYesRate: typeof g.reader_yes_rate === 'number' && Number.isFinite(g.reader_yes_rate) ? g.reader_yes_rate : null,
      byCashier: (g.by_cashier ?? [])
        .map((r) => {
          const totalCents = finite(r.gifts_cents) + finite(r.round_ups_cents);
          const count = finite(r.gifts) + finite(r.round_ups);
          return {
            staffId: r.staff_id ?? '',
            name: r.name || r.staff_id || 'Staff',
            count,
            totalCents,
          };
        })
        .filter((r) => r.totalCents > 0 || r.count > 0),
    },
  };
}
