/**
 * Use tax on the month's return page, from Medusa's worksheet.
 * Run: npm test (or node --test src/lib/sales-tax)
 * Every item and amount here is made up.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gtcReturn } from './figures.mjs';
import { shortDay, useTaxStep, withUseTax } from './use-tax.mjs';

const USE = {
  rate_bps: 775,
  cost_cents: 19500,
  by_purpose: { store_use: 6500, donated: 13000 },
  state: { code: '000', name: 'Georgia', rate_bps: 400, taxable_cents: 19500, tax_cents: 780 },
  local: { code: '060', name: 'Fulton', rate_bps: 375, taxable_cents: 19500, tax_cents: 731 },
  tax_cents: 1511,
  cost_missing: 0,
  items: [
    { disposal_id: 'disp_1', posted_on: '2026-11-10', variant_id: 'v1', quantity: 1, purpose: 'store_use', reason: 'Lamp for the office', cost_cents: 6500, title: 'Brass Table Lamp' },
    { disposal_id: 'disp_2', posted_on: '2026-11-12', variant_id: 'v2', quantity: 2, purpose: 'donated', reason: 'Raffle prizes', cost_cents: 13000, title: 'Linen Throw Pillow' },
  ],
};

test('nothing to show when no stock was taken out', () => {
  assert.equal(useTaxStep(null), null);
  assert.equal(useTaxStep({ ...USE, items: [] }), null);
});

test('rows follow the Tax Center: what the stock cost, by place, ready to copy', () => {
  const step = useTaxStep(USE);
  assert.deepEqual(step.rows, [
    { code: '000', name: 'Georgia', rate: 0.04, taxable: 19500, due: 780, copy: '195.00' },
    { code: '060', name: 'Fulton', rate: 0.0375, taxable: 19500, due: 731, copy: '195.00' },
  ]);
  assert.equal(step.tax, 1511);
  assert.equal(step.forStore, 6500);
  assert.equal(step.givenAway, 13000);
});

test('each item says what, why and what it cost', () => {
  const [lamp, pillows] = useTaxStep(USE).items;
  assert.deepEqual(lamp, { day: '2026-11-10', title: 'Brass Table Lamp', quantity: 1, why: 'For the store', note: 'Lamp for the office', cost: 6500 });
  assert.equal(pillows.why, 'Given away');
  assert.equal(pillows.quantity, 2);
  assert.equal(shortDay(lamp.day), 'Nov 10');
});

test('use tax adds to line 8 and what is due, never to vendor’s compensation', () => {
  const g = gtcReturn({ totalSales: 3797500, exempt: 100000, collected: 286786, counties: [{ name: 'Fulton', code: '060', rate: 0.0375, taxable: 3697500 }] });
  const t = withUseTax(g, 1511);
  assert.equal(t.line5, 1511);
  assert.equal(t.line8, g.line4 + 1511);
  assert.equal(t.pay, g.pay + 1511);
  assert.deepEqual(withUseTax(g, null), { line5: 0, line8: g.line4, pay: g.pay });
});
