/**
 * Use tax for a month's return, from Medusa's ST-3 worksheet (GET /admin/reports/tax,
 * `worksheet.use_tax`). It's owed on stock the store took for its own use or gave away,
 * on what that stock cost, at the store's rate. These shape it for the Tax Center's
 * "Calculate Total Use Tax" step and add it to what the return asks the store to pay.
 * Pure, so the tests feed it plain objects.
 */

const WHY = { store_use: 'For the store', donated: 'Given away' };

/** Cents as the Tax Center takes them: 1234.5, no commas or dollar sign. */
const plain = (c) => (c / 100).toFixed(2);

/**
 * The step's rows and items, or null when nothing is owed. Each row is a place the use tax
 * goes to, as in Part B, with the amount the Tax Center asks for: what the stock cost.
 */
export function useTaxStep(use) {
  if (!use || !Array.isArray(use.items) || use.items.length === 0) return null;
  const rows = [use.state, use.local].map((r) => ({
    code: r.code,
    name: r.name,
    rate: r.rate_bps / 10000,
    taxable: r.taxable_cents,
    due: r.tax_cents,
    copy: plain(r.taxable_cents),
  }));
  const items = use.items.map((i) => ({
    day: i.posted_on,
    title: i.title || 'An item',
    quantity: i.quantity,
    why: WHY[i.purpose] ?? 'Taken out',
    note: i.reason,
    cost: i.cost_cents,
  }));
  return {
    rows,
    items,
    cost: use.cost_cents,
    tax: use.tax_cents,
    forStore: use.by_purpose?.store_use ?? 0,
    givenAway: use.by_purpose?.donated ?? 0,
    noCost: use.cost_missing ?? 0,
  };
}

/**
 * The return's totals with use tax added. Line 5 is use tax, line 8 is lines 4 and 5, and
 * line 13 adds it to what's due. Vendor's compensation is for collecting sales tax, so it
 * stays as the Tax Center works it out on sales tax.
 */
export function withUseTax(g, useCents) {
  const use = Math.max(0, Number(useCents) || 0);
  return { line5: use, line8: g.line4 + use, pay: g.pay + use };
}

/** "Nov 10" for a YYYY-MM-DD day. */
export const shortDay = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
