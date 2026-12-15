/**
 * Use tax for a month's return, from Medusa's ST-3 worksheet (GET /admin/reports/tax,
 * `worksheet.use_tax`). Georgia's use tax is owed on stock the store took for its own use
 * or gave away, on what that stock cost, at the store's rate. It's line 5 of the ST-3 and
 * the Tax Center's "Calculate Total Use Tax" step (dor.georgia.gov/node/57651). These shape
 * it for that step and add it to what the return asks the store to pay.
 *
 * What comes back from Medusa is checked before anything reads it: a response in any other
 * shape is "unread", the same as Medusa being down, so a bad answer can never break the
 * page or pass for "nothing owed".
 */
import { plainCents } from './figures.mjs';

const WHY = { store_use: 'For the store', donated: 'Given away' };

const isCents = (v) => Number.isInteger(v) && v >= 0;
const isRow = (r) =>
  !!r && typeof r === 'object' && typeof r.code === 'string' && typeof r.name === 'string' &&
  Number.isInteger(r.rate_bps) && r.rate_bps > 0 && isCents(r.taxable_cents) && isCents(r.tax_cents);
const isItem = (i) =>
  !!i && typeof i === 'object' && typeof i.posted_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.posted_on) &&
  Number.isInteger(i.quantity) && i.quantity > 0 && typeof i.purpose === 'string' && Number.isInteger(i.cost_cents);

/**
 * @typedef {{ code: string, name: string, rate: number, taxable: number, due: number, copy: string }} UseTaxRow
 * @typedef {{ day: string, title: string, quantity: number, why: string, note: string, cost: number }} UseTaxLine
 * @typedef {{ status: 'owed', rows: UseTaxRow[], items: UseTaxLine[], cost: number, tax: number, noCost: number }} UseTaxOwed
 * @typedef {{ status: 'none' } | { status: 'unread' } | { status: 'not_connected' } | UseTaxOwed} UseTaxRead
 */

/**
 * The month's use tax, as one of:
 *  - `{ status: 'none' }`: the books say nothing was taken out;
 *  - `{ status: 'owed', rows, items, ... }`: the rows to type, the tax, and each item;
 *  - `{ status: 'unread' }`: the answer wasn't in the shape the books send.
 * @param {any} use
 * @returns {UseTaxRead}
 */
export function useTaxFrom(use) {
  if (!use || typeof use !== 'object' || !Array.isArray(use.items)) return { status: 'unread' };
  if (use.items.length === 0) return { status: 'none' };
  const places = [use.state, ...(Array.isArray(use.jurisdictions) ? use.jurisdictions : [])];
  if (
    places.length < 2 || !places.every(isRow) || !use.items.every(isItem) || !isCents(use.tax_cents) ||
    !isCents(use.cost_cents) || !Array.isArray(use.cost_missing)
  ) {
    return { status: 'unread' };
  }
  return {
    status: 'owed',
    rows: places.map((r) => ({
      code: r.code,
      name: r.name,
      rate: r.rate_bps / 10000,
      taxable: r.taxable_cents,
      due: r.tax_cents,
      copy: plainCents(r.taxable_cents),
    })),
    items: use.items.map((i) => ({
      day: i.posted_on,
      title: typeof i.title === 'string' && i.title ? i.title : 'An item',
      quantity: i.quantity,
      why: WHY[i.purpose] ?? 'Taken out',
      note: typeof i.reason === 'string' ? i.reason : '',
      cost: i.cost_cents,
    })),
    cost: use.cost_cents,
    tax: use.tax_cents,
    noCost: use.cost_missing.length,
  };
}

/**
 * Reads the month's use tax. `read` asks Medusa for the worksheet, or is null when the admin
 * isn't connected to Medusa, which is its own state: nothing was read, so nothing is claimed.
 */
/**
 * @param {null | (() => Promise<any>)} read
 * @returns {Promise<UseTaxRead>}
 */
export async function monthUseTax(read) {
  if (!read) return { status: 'not_connected' };
  try {
    return useTaxFrom((await read())?.worksheet?.use_tax);
  } catch {
    return { status: 'unread' };
  }
}

/** The use tax a read adds to what's due: only what the books said was owed. */
/** @param {UseTaxRead | null | undefined} read */
export const useTaxCents = (read) => (read?.status === 'owed' ? read.tax : 0);

/**
 * The return's totals with use tax added. Line 5 is use tax and line 8 is lines 4 + 5, as the
 * ST-3 lays them out; line 13 adds it to what's due. Vendor's compensation is for collecting
 * and paying over the tax collected from buyers (O.C.G.A. § 48-8-50), so it stays as the Tax
 * Center works it out on sales tax. The accountant confirms this.
 */
export function withUseTax(g, useCents) {
  const use = Number.isInteger(useCents) && useCents > 0 ? useCents : 0;
  return { line5: use, line8: g.line4 + use, pay: g.pay + use };
}

/** "Nov 10" for a YYYY-MM-DD day. */
export const shortDay = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
