/**
 * What the Books pages work out for the bookkeeper and the accountant: which period
 * the journal export covers, which months can be closed and what closing one does,
 * and how liabilities read. Medusa holds the books; these only read its answers.
 */

/** The three Books pages, in the order their tabs show. */
export const BOOKS_PAGES = [
  { href: '/admin/sales-tax/books/', label: 'Journal export' },
  { href: '/admin/sales-tax/books/close/', label: 'Close a month' },
  { href: '/admin/sales-tax/books/liabilities/', label: 'Liabilities' },
] as const;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Today at the store, as YYYY-MM-DD. */
export const storeToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);

const isDay = (value: string) => DAY_RE.test(value) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;

export function monthEnd(month: string): string {
  const [year, num] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(year, num, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function shiftMonth(month: string, by: number): string {
  const [year, num] = month.split('-').map(Number);
  return new Date(Date.UTC(year, num - 1 + by, 1)).toISOString().slice(0, 7);
}

export const nextDay = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** "November 2026". */
export const monthLabel = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "November 30, 2026". */
export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** "Nov 30". */
export const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "$1,234.56", with a minus sign for a negative amount. */
export function money(cents: number): string {
  const words = `$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return cents < 0 ? `−${words}` : words;
}

/** The finished months to pick from, newest first: the last 12, then this month so far. */
export function monthChoices(today: string, count = 12): { month: string; label: string }[] {
  const current = today.slice(0, 7);
  const months = Array.from({ length: count }, (_, i) => shiftMonth(current, -1 - i));
  return [{ month: current, label: `${monthLabel(current)}, so far` }, ...months.map((month) => ({ month, label: monthLabel(month) }))];
}

export type ExportPeriod =
  | { ok: true; by: 'month' | 'dates'; month: string | null; from: string; to: string }
  | { ok: false; by: 'dates'; from: string; to: string; problem: string };

/**
 * The period the journal export page shows, from its address: `?month=2026-11`, or
 * `?from=&to=` for any dates. Last month when it names neither, and when dates are
 * asked for with none picked yet.
 */
export function exportPeriod(params: URLSearchParams, today: string): ExportPeriod {
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const last = shiftMonth(today.slice(0, 7), -1);
  if (params.get('by') === 'dates' && !from && !to) {
    return { ok: true, by: 'dates', month: null, from: `${last}-01`, to: monthEnd(last) };
  }
  if (params.get('by') === 'dates' || from || to) {
    if (!isDay(from) || !isDay(to)) return { ok: false, by: 'dates', from, to, problem: 'Pick a first and a last day.' };
    if (from > to) return { ok: false, by: 'dates', from, to, problem: 'The first day has to come before the last.' };
    const days = Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
    if (days > 400) return { ok: false, by: 'dates', from, to, problem: 'Pick 400 days or fewer.' };
    return { ok: true, by: 'dates', month: null, from, to };
  }
  const asked = params.get('month') ?? '';
  const month = MONTH_RE.test(asked) ? asked : last;
  return { ok: true, by: 'month', month, from: `${month}-01`, to: monthEnd(month) };
}

/** "November 2026", or "Nov 3 to Nov 20, 2026" for other dates. */
export function periodWords(from: string, to: string): string {
  if (from.endsWith('-01') && to === monthEnd(from.slice(0, 7))) return monthLabel(from.slice(0, 7));
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return sameYear ? `${shortDay(from)} to ${shortDay(to)}, ${to.slice(0, 4)}` : `${dayLabel(from)} to ${dayLabel(to)}`;
}

/** Where the browser downloads the export: the admin's own line to Medusa. */
export const exportHref = (from: string, to: string, format: 'csv' | 'json') =>
  `/api/admin/medusa/reports/journal-export/?${new URLSearchParams({ from, to, format })}`;

/** A month as `GET /admin/reports/periods` gives it. */
export interface PeriodMonth {
  month: string;
  from: string;
  to: string;
  entries: number;
  debit_cents: number;
  credit_cents: number;
  balances: boolean;
  over: boolean;
  closed: boolean;
  closed_by: string | null;
  closed_at: string | null;
  can_close: boolean;
  why_not: string | null;
}

export interface Periods {
  today: string;
  closed_through: string | null;
  closed_by: string | null;
  closed_at: string | null;
  months: PeriodMonth[];
}

export interface ClosePlan {
  month: string;
  /** It can be closed now. */
  canClose: boolean;
  /** Open months before it that close with it, oldest first, as words. */
  alsoCloses: string[];
  /** Why it can't be closed, when it's open. */
  blocked: string | null;
}

/**
 * What closing each month would do. Closing a month closes every open month before it,
 * so one that doesn't balance stops every month after it too.
 */
export function closePlans(months: PeriodMonth[]): Map<string, ClosePlan> {
  const oldestFirst = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const plans = new Map<string, ClosePlan>();
  const openBefore: PeriodMonth[] = [];
  for (const m of oldestFirst) {
    if (m.closed) {
      plans.set(m.month, { month: m.month, canClose: false, alsoCloses: [], blocked: null });
      continue;
    }
    const offBefore = openBefore.find((earlier) => !earlier.balances);
    const blocked = !m.over
      ? `${monthLabel(m.month)} isn’t over yet.`
      : !m.balances
        ? `${monthLabel(m.month)} doesn’t balance, so it can’t be closed.`
        : offBefore
          ? `${monthLabel(offBefore.month)} doesn’t balance, and it would close too.`
          : null;
    plans.set(m.month, {
      month: m.month,
      canClose: blocked === null,
      alsoCloses: openBefore.map((earlier) => monthLabel(earlier.month)),
      blocked,
    });
    openBefore.push(m);
  }
  return plans;
}

/** A list read the way a person says it: "A", "A and B", "A, B and C". */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** What the Close dialog says, so nobody closes a month without knowing what it means. */
export function closeWords(month: PeriodMonth, plan: ClosePlan): { title: string; lines: string[]; button: string } {
  const name = monthLabel(month.month);
  const short = new Date(`${month.month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  const lines = [
    `This closes the books through ${dayLabel(month.to)}. A closed month can’t change, and it can’t be opened again.`,
    `If a register syncs a sale from ${short} later, it goes on the next open day, ${dayLabel(nextDay(month.to))}, so it’s on next month’s return and this one stays as filed.`,
  ];
  const open = plan.alsoCloses;
  if (open.length > 2) {
    lines.push(`The ${open.length} months before it, ${open[0]} to ${open[open.length - 1]}, are still open and will close with it.`);
  } else if (open.length) {
    lines.push(`${listWords(open)} ${open.length === 1 ? 'is' : 'are'} still open and will close with it.`);
  }
  return { title: `Close ${name}?`, lines, button: `Close ${short}` };
}

/** A liability as `GET /admin/reports/balance` gives it. */
export interface Liability {
  type: string;
  accounts: number;
  cents: number;
}

export const LIABILITY_LABELS: Record<string, { label: string; note: string }> = {
  gift_card: { label: 'Gift cards', note: 'owed to card holders' },
  store_credit: { label: 'Store credit', note: 'owed to customers' },
  special_order_deposit: { label: 'Special-order deposits', note: 'paid for, not yet picked up' },
};

/** Gift cards, store credit and deposits, in that order, with none left out when there's no balance. */
export function liabilityRows(rows: Liability[]): (Liability & { label: string; note: string })[] {
  return Object.entries(LIABILITY_LABELS).map(([type, words]) => {
    const row = rows.find((r) => r.type === type);
    return { type, accounts: row?.accounts ?? 0, cents: row?.cents ?? 0, ...words };
  });
}

/** The day the Liabilities page compares with today: `?on=`, when it's a real day no later than today. */
export function liabilityDay(params: URLSearchParams, today: string): { on: string | null; problem: string | null } {
  const asked = params.get('on') ?? '';
  if (!asked || asked === today) return { on: null, problem: null };
  if (!isDay(asked)) return { on: null, problem: 'Pick a day.' };
  if (asked > today) return { on: null, problem: 'Pick today or a day before it.' };
  return { on: asked, problem: null };
}
