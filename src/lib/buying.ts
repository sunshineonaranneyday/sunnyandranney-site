/** Shared by the buying, receiving and vendor pages: their shapes and how they read. */

export interface PurchaseOrderSummary {
  id: string;
  display_number: string;
  vendor_id: string;
  vendor_name: string;
  vendor_code: string | null;
  status: PoStatus;
  ordered_at: string | null;
  expected_on: string | null;
  vendor_confirmation: string | null;
  confirmed_on: string | null;
  created_at: string;
  line_count: number;
  units: number;
  received: number;
  total_cents: number;
}

export type PoStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';

export interface PoLine {
  id: string;
  position: number;
  variant_id: string;
  vendor_sku: string | null;
  /** What the vendor is to make (for Best: finish, cover and grade) and who it's for. */
  vendor_options?: string | null;
  title: string;
  quantity_ordered: number;
  quantity_received: number;
  quantity_refused: number;
  quantity_cancelled: number;
  unit_cost_cents: number;
  expected_on: string | null;
  outstanding: number;
  thumbnail: string | null;
  barcode: string | null;
  price_cents: number | null;
}

export interface PurchaseOrder extends Omit<PurchaseOrderSummary, 'vendor_name' | 'vendor_code' | 'line_count' | 'units' | 'received' | 'total_cents'> {
  vendor: { id: string; name: string; code: string | null; email: string | null };
  /** Each time it was emailed to the vendor, newest first. */
  emails: OrderEmail[];
  location_id: string;
  freight_estimate_cents: number;
  terms_days: number | null;
  notes: string | null;
  lines: PoLine[];
  receipts: { id: string; received_at: string; received_by: string; freight_cents: number; lines: { accepted: number; damaged: number; refused: number }[] }[];
  invoices: { id: string; number: string; invoice_date: string; total_cents: number }[];
}

export interface Vendor {
  id: string;
  name: string;
  code: string | null;
  aliases: string[];
  kind: 'wholesale' | 'retail' | 'house';
  active: boolean;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  account_number: string | null;
  terms_days: number | null;
  lead_days: number | null;
  minimum_order_cents: number | null;
  notes: string | null;
}

export const STATUS: Record<PoStatus, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'badge' },
  ordered: { label: 'Ordered', badge: 'badge badge-sent' },
  partially_received: { label: 'Partly received', badge: 'badge badge-pending' },
  received: { label: 'Received', badge: 'badge badge-approved' },
  cancelled: { label: 'Cancelled', badge: 'badge badge-rejected' },
};

export function money(cents: number | null | undefined, opts: { whole?: boolean } = {}): string {
  if (cents === null || cents === undefined) return '—';
  const sign = cents < 0 ? '−' : '';
  const abs = Math.abs(cents);
  if (opts.whole) return `${sign}$${Math.round(abs / 100).toLocaleString('en-US')}`;
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
}

/** A calendar day as the store says it: "Tue, Nov 10". */
export function day(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
}

/** Days from today to a YYYY-MM-DD day, in the store's time zone. Negative is late. */
export function daysUntil(value: string | null | undefined, now = new Date()): number | null {
  if (!value) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
  return Math.round((Date.parse(`${value.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

const daysLate = (n: number) => `${-n} day${n === -1 ? '' : 's'} late`;

export function whenLabel(expected: string | null): { text: string; late: boolean } {
  const n = daysUntil(expected);
  if (n === null) return { text: 'No date yet', late: false };
  if (n < 0) return { text: daysLate(n), late: true };
  if (n === 0) return { text: 'Due today', late: false };
  if (n === 1) return { text: 'Due tomorrow', late: false };
  return { text: `Due ${day(expected)}`, late: false };
}

/**
 * A register sale line waiting for a cost: a special order the store hasn't bought
 * yet or hasn't received, or something sold with no cost. From
 * `purchasing/costs-to-match` in Medusa.
 */
export interface AwaitingCost {
  sale_line_id: string;
  /** client_sale_id:line_id, what a PO line bought for it names. */
  for_sale_line: string;
  receipt_number: string;
  sold_at: string;
  title: string;
  sku: string | null;
  variant_id: string | null;
  quantity: number;
  unit_price_cents: number;
  fulfillment_method: string;
  promise_date: string | null;
  costed: number;
  on_order: number;
  needs_po: number;
  needs_cost: number;
  vendor_id: string | null;
  po_lines: { purchase_order_id: string; number: number; status: string; line_id: string; quantity: number; received: number; unit_cost_cents: number }[];
}

/** One vendor with something to buy, from `purchasing/to-buy` in Medusa. */
export interface ToBuyVendor {
  id: string;
  name: string;
  code: string | null;
  kind: 'wholesale' | 'retail';
  minimum_order_cents: number | null;
  items: number;
  units: number;
  out_of_stock: number;
  total_cents: number;
  unpriced: number;
  below_minimum: boolean;
  top: { variant_id: string; title: string | null; suggested: number }[];
  specials: AwaitingCost[];
  drafts: { id: string; display_number: string }[];
}

/** Whose stock counts suggestions read: Medusa's own once both buildings are counted, Shopify's until then. */
export interface StockRead {
  stock: { from: 'ledger' | 'shopify' | null; as_of: string | null };
}

/** The import runs once a night, so counts older than a day and a slow run mean one didn't. */
const COUNTS_OLD_MS = 26 * 3_600_000;

/** What to say about the stock counts behind a suggestion. Nothing once they're Medusa's own. */
export function stockNote({ stock }: StockRead, now = new Date()): { text: string; old: boolean } | null {
  if (stock.from === 'ledger') return null;
  if (!stock.from || !stock.as_of) {
    return { text: "There are no stock counts yet, so we can't tell what's running low.", old: false };
  }
  const at = new Date(stock.as_of);
  const read = at.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  const old = now.getTime() - at.getTime() > COUNTS_OLD_MS;
  return old
    ? { text: `These stock counts are from ${read}, and what's sold since isn't in them. The nightly import hasn't finished since then. Run it in Medusa, under Settings.`, old }
    : { text: `Stock counts as of ${read}.`, old };
}

export interface ToBuy extends StockRead {
  vendors: ToBuyVendor[];
  /** Special orders no vendor is known for. */
  unplaced: AwaitingCost[];
}

/**
 * "promised Tue, Dec 8, 2 days late": the day a customer was promised, with lateness in
 * words, not only color. With no day promised, the day it was sold.
 */
export function promise(sale: Pick<AwaitingCost, 'promise_date' | 'sold_at'>, now = new Date()): { text: string; late: boolean } {
  const left = daysUntil(sale.promise_date, now);
  if (left === null) return { text: `sold ${day(sale.sold_at)}`, late: false };
  return { text: `promised ${day(sale.promise_date)}${left < 0 ? `, ${daysLate(left)}` : ''}`, late: left < 0 };
}

/** The numbers over the What to buy list, and what it says when there's nothing on it. */
export function toBuySummary(data: ToBuy, now = new Date()) {
  const specials = [...data.vendors.flatMap((v) => v.specials), ...data.unplaced];
  const soonest = specials.filter((s) => s.promise_date).sort((a, b) => a.promise_date!.localeCompare(b.promise_date!))[0];
  const ordering = data.vendors.filter((v) => v.items > 0);
  const add = (pick: (v: ToBuyVendor) => number) => ordering.reduce((sum, v) => sum + pick(v), 0);
  return {
    specials: specials.length,
    soonest: soonest ? promise(soonest, now) : null,
    ordering: ordering.length,
    total_cents: add((v) => v.total_cents),
    out_of_stock: add((v) => v.out_of_stock),
    unpriced: add((v) => v.unpriced),
    // Only when nothing at all waits: an order with no vendor yet is still something to buy.
    empty:
      data.vendors.length || data.unplaced.length
        ? null
        : data.stock.from
          ? { title: 'Nothing to buy today', text: 'Everything that sold at least twice is on hand or on its way, and every special order is on a PO.' }
          : { title: 'No special orders to buy', text: "A special order shows here as soon as it's sold at the register, until it's on a PO." },
  };
}

/** How far an order is under the vendor's minimum. */
export const underMinimum = (v: Pick<ToBuyVendor, 'below_minimum' | 'minimum_order_cents' | 'total_cents'>) =>
  v.below_minimum && v.minimum_order_cents ? v.minimum_order_cents - v.total_cents : 0;

export interface LineNow {
  id: string;
  q: number;
  c: number;
}

/** What a draft's boxes say that isn't saved: `typed` is each line's units and dollars as they stand. */
export function draftChanges(saved: LineNow[], typed: (id: string) => { units: string; cost: string }) {
  return saved.flatMap((line): ({ id: string; remove: true } | { id: string; quantity_ordered: number; unit_cost_cents: number })[] => {
    const { units, cost } = typed(line.id);
    const q = Math.max(0, Math.floor(Number(units) || 0));
    const dollars = parseFloat(cost.replace(/[^0-9.]/g, ''));
    const c = Number.isFinite(dollars) ? Math.round(dollars * 100) : line.c;
    if (q === 0) return [{ id: line.id, remove: true }];
    return q !== line.q || c !== line.c ? [{ id: line.id, quantity_ordered: q, unit_cost_cents: c }] : [];
  });
}

/** One email of a PO to its vendor. `unsure` never got an answer, so it may have gone. */
export interface OrderEmail {
  id: string;
  to: string;
  subject: string;
  text: string;
  status: 'sending' | 'sent' | 'failed' | 'unsure';
  reason: string | null;
  sent_by: string;
  created_at: string;
}

/** PO-0012, as the admin shows a PO number. */
export const poNumber = (n: number) => `PO-${String(n).padStart(4, '0')}`;
