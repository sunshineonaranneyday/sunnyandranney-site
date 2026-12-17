/**
 * What the Books pages work out for the bookkeeper and the accountant: which period
 * the journal export covers, which months can be closed and what closing one does,
 * and how liabilities read. Medusa holds the books; these only read its answers.
 */

/** The Books pages, in the order their tabs show. */
export const BOOKS_PAGES = [
  { href: '/admin/sales-tax/books/', label: 'Journal export' },
  { href: '/admin/sales-tax/books/reports/', label: 'Store reports' },
  { href: '/admin/sales-tax/books/tie-out/', label: 'Tie-out' },
  { href: '/admin/sales-tax/books/cases/', label: 'Cases & stuck sales' },
  { href: '/admin/sales-tax/books/liabilities/', label: 'Liabilities' },
  { href: '/admin/sales-tax/books/close/', label: 'Close a month' },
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

/** The file name a download's Content-Disposition gives, or `fallback` when it gives none. */
export function downloadName(disposition: string | null, fallback: string): string {
  return disposition?.match(/filename="([^"]+)"/)?.[1] ?? fallback;
}

/** A month as `GET /admin/reports/periods` gives it. Medusa decides what can close. */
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
  /** Open months before it that its close would close too, oldest first, from the whole ledger. */
  also_closes: string[];
}

export interface Periods {
  today: string;
  closed_through: string | null;
  closed_by: string | null;
  closed_at: string | null;
  months: PeriodMonth[];
}

/** Medusa's reasons end without a full stop; the page's sentences have one. */
export const sentence = (words: string) => words.replace(/'/g, '’').replace(/\.?$/, '.');

/** Newest first, whatever order they came in. */
export const newestFirst = (months: PeriodMonth[]) => [...months].sort((a, b) => b.month.localeCompare(a.month));

/**
 * What "Next to close" says: the oldest month that can close now, or, when none can
 * because a finished month won't balance, that month by name.
 */
export function nextToClose(months: PeriodMonth[]): { month: string | null; title: string; note: string } {
  const oldestFirst = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const next = oldestFirst.find((m) => m.can_close);
  if (next) return { month: next.month, title: monthLabel(next.month), note: 'Once its sales tax return is filed' };
  const stuck = oldestFirst.find((m) => !m.closed && m.over && m.why_not);
  if (stuck?.why_not) return { month: null, title: 'Nothing can close', note: sentence(stuck.why_not) };
  return { month: null, title: 'Nothing yet', note: 'A month can close the day after it ends' };
}

/** A list read the way a person says it: "A", "A and B", "A, B and C". */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * What the Close dialog says, so nobody closes a month without knowing what it means.
 * `filed` is when its sales tax return was marked filed, null when it wasn't, and
 * undefined when the sales tax records couldn't be read.
 */
export function closeWords(month: PeriodMonth, filed?: string | null): { title: string; lines: string[]; warning: string | null; button: string } {
  const name = monthLabel(month.month);
  const short = new Date(`${month.month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  const lines = [
    `This closes the books through ${dayLabel(month.to)}. A closed month can’t change, and it can’t be opened again.`,
    `If a register syncs a sale from ${short} later, it goes on the next open day, ${dayLabel(nextDay(month.to))}, so it’s on next month’s return and this one stays as filed.`,
  ];
  const open = month.also_closes.map(monthLabel);
  if (open.length > 2) {
    lines.push(`The ${open.length} months before it, ${open[0]} to ${open[open.length - 1]}, are still open and will close with it.`);
  } else if (open.length) {
    lines.push(`${listWords(open)} ${open.length === 1 ? 'is' : 'are'} still open and will close with it.`);
  }
  const warning = filed === null ? `${name}’s sales tax return isn’t marked filed yet.` : null;
  return { title: `Close ${name}?`, lines, warning, button: `Close ${short}` };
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

/**
 * Gift cards, store credit and deposits, in that order, with none left out when there's
 * no balance. A kind Medusa adds later gets its own row, so the total is never short.
 */
export function liabilityRows(rows: Liability[]): (Liability & { label: string; note: string })[] {
  const known = Object.entries(LIABILITY_LABELS).map(([type, words]) => {
    const row = rows.find((r) => r.type === type);
    return { type, accounts: row?.accounts ?? 0, cents: row?.cents ?? 0, ...words };
  });
  const other = rows
    .filter((r) => !LIABILITY_LABELS[r.type])
    .map((r) => {
      const words = r.type.replace(/_/g, ' ');
      return { ...r, label: words.charAt(0).toUpperCase() + words.slice(1), note: 'owed' };
    });
  return [...known, ...other];
}

/** The day the Liabilities page compares with today: `?on=`, when it's a real day no later than today. */
export function liabilityDay(params: URLSearchParams, today: string): { on: string | null; problem: string | null } {
  const asked = params.get('on') ?? '';
  if (!asked || asked === today) return { on: null, problem: null };
  if (!isDay(asked)) return { on: null, problem: 'Pick a day.' };
  if (asked > today) return { on: null, problem: 'Pick today or a day before it.' };
  return { on: asked, problem: null };
}

/*
 * The Tie-out page: each night Medusa checks the past week's sales, tax and payments in the
 * reports against the old register's own sales report (`GET /admin/reports/tie-out`), and
 * each morning keeps the day before's journal file (`GET /admin/reports/journal-files`).
 *
 * Check now (`POST /admin/reports/tie-out`, Medusa's spec/reports) runs the night's check while
 * the manager waits: the same 7 store days before today, each day saved again and its case
 * opened, updated or closed to match, never doubled, so pressing it twice is safe. It answers
 * the same `days` as the GET. A database advisory lock returns 409 when another check is
 * already running (or when Shopify is retired or keys are missing), and 502 if Shopify's
 * reports fail, saving nothing.
 */

export type TieOutFigures = { net_sales_cents: number; tax_cents: number; tenders: Record<string, number> };

export interface TieOutDifference {
  /** `net_sales`, `tax`, or `tender:<type>`. */
  what: string;
  ours: number;
  theirs: number;
  off_cents: number;
}

export type TieOutReason =
  | { kind: 'gifts'; cents: number }
  | { kind: 'added_later'; receipt_number: string; counted_on: string; cents: number; tax_cents: number };

export interface TieOutDay {
  day: string;
  status: 'matched' | 'explained' | 'off';
  off_cents: number;
  ours: TieOutFigures & { gifts_cents: number };
  theirs: TieOutFigures;
  differences: TieOutDifference[];
  reasons: TieOutReason[];
  checks: number;
  checked_at: string;
  case: { id: string; status: 'open' | 'resolved' } | null;
}

export interface JournalFile {
  day: string;
  status: 'ready' | 'refused';
  lines: number;
  debit_cents: number;
  credit_cents: number;
  closed: boolean;
  reason: string | null;
  built_at: string;
}

const TENDER_NAMES: Record<string, string> = {
  card: 'Card payments',
  cash: 'Cash',
  check: 'Checks',
  gift_card: 'Gift card payments',
  store_credit: 'Store credit used',
  other: 'Other payments',
};

/** What a figure the tie-out checks is called on the page. */
export function figureLabel(what: string): string {
  if (what === 'net_sales') return 'Net sales';
  if (what === 'tax') return 'Tax';
  const tender = what.replace(/^tender:/, '');
  const words = tender.replace(/_/g, ' ');
  return TENDER_NAMES[tender] ?? `${words.charAt(0).toUpperCase()}${words.slice(1)} payments`;
}

/** "Mon, Dec 14". */
export const weekdayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** The day's badge: matches, explained or off, by how much. */
export function tieOutBadge(day: Pick<TieOutDay, 'status' | 'off_cents'>): { label: string; tone: 'approved' | 'pending' | 'alert' } {
  if (day.status === 'matched') return { label: 'Matches', tone: 'approved' };
  const by = money(Math.abs(day.off_cents));
  return day.status === 'explained' ? { label: `Explained, ${by}`, tone: 'pending' } : { label: `Off by ${by}`, tone: 'alert' };
}

/** "Net sales: $0.00 here, $10.00 on the old register's report". */
export const differenceWords = (d: TieOutDifference) =>
  `${figureLabel(d.what)}: ${money(d.ours)} here, ${money(d.theirs)} on the old register’s report`;

/** What's known about a day's figures, in a sentence. Null for a kind this page doesn't know yet, which it leaves out. */
export function reasonWords(reason: TieOutReason | { kind: string }): string | null {
  if (reason.kind === 'gifts' && 'cents' in reason) {
    return `Includes ${money(reason.cents)} of gifts sold as products, which the old register’s report counts as sales.`;
  }
  if (reason.kind === 'added_later' && 'receipt_number' in reason) {
    return `Order ${reason.receipt_number} had ${money(reason.cents)} added later, with ${money(reason.tax_cents)} tax. It counts here on ${shortDay(reason.counted_on)}, the night the import first saw it, so the old register’s report can have it a day earlier.`;
  }
  return null;
}

/** The days a nightly check covers: the 7 before today, newest first, one row each, whatever order Medusa sent. */
export function tieOutWeek(days: TieOutDay[], today: string): TieOutDay[] {
  const first = shiftDay(today, -7);
  const byDay = new Map(days.filter((d) => d.day >= first && d.day < today).map((d) => [d.day, d]));
  return [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));
}

const shiftDay = (day: string, by: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

/** How the week reads at the top of the page: `days` is tieOutWeek's, the same list the table shows. */
export function tieOutSummary(days: TieOutDay[]): { matched: number; explained: number; off: number; openCases: number; checkedAt: string | null } {
  const count = (status: TieOutDay['status']) => days.filter((d) => d.status === status).length;
  const latest = days.reduce<string | null>((at, d) => (!at || d.checked_at > at ? d.checked_at : at), null);
  return {
    matched: count('matched'),
    explained: count('explained'),
    off: count('off'),
    openCases: days.filter((d) => d.case?.status === 'open').length,
    checkedAt: latest,
  };
}

/** Where the browser downloads one morning's journal file: the admin's own line to Medusa. */
export const journalFileHref = (day: string, format: 'csv' | 'json') =>
  `/api/admin/medusa/reports/journal-files/${day}/?${new URLSearchParams({ format })}`;

/** A file's state: closed and final, open and may still change, or no file because it doesn't balance. */
export function journalFileState(file: JournalFile): { label: string; tone: '' | 'open' | 'alert'; note: string } {
  if (file.status === 'refused') return { label: 'Doesn’t balance', tone: 'alert', note: file.reason ? sentence(file.reason) : '' };
  if (file.closed) return { label: 'Closed', tone: '', note: 'This file won’t change.' };
  return { label: 'Open', tone: 'open', note: 'Made again if a register syncs late.' };
}
