/**
 * Use tax on the month's return page, from Medusa's worksheet.
 * Run: npm test (or node --test src/lib/sales-tax)
 * Every item and amount here is made up.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gtcReturn } from './figures.mjs';
import { readyEmail, reminderEmail, USE_TAX_LINE } from './report.mjs';
import { monthUseTax, shortDay, useTaxCents, useTaxFrom, withUseTax } from './use-tax.mjs';

const USE = {
  cost_cents: 19500,
  by_purpose: { store_use: 6500, donated: 13000 },
  state: { code: '000', name: 'Georgia', rate_bps: 400, taxable_cents: 19500, tax_cents: 780 },
  jurisdictions: [{ code: '060', name: 'Fulton', rate_bps: 375, taxable_cents: 19500, tax_cents: 731 }],
  tax_cents: 1511,
  cost_missing: [],
  items: [
    { disposal_id: 'disp_1', posted_on: '2026-11-10', variant_id: 'v1', quantity: 1, purpose: 'store_use', reason: 'Lamp for the office', cost_cents: 6500, tax_rate_bps: 775, title: 'Brass Table Lamp' },
    { disposal_id: 'disp_2', posted_on: '2026-11-12', variant_id: 'v2', quantity: 2, purpose: 'donated', reason: 'Raffle prizes', cost_cents: 13000, tax_rate_bps: 775, title: 'Linen Throw Pillow' },
  ],
};

test('nothing taken out is "none", and only a real answer can say so', () => {
  assert.deepEqual(useTaxFrom({ ...USE, items: [] }), { status: 'none' });
  assert.deepEqual(useTaxFrom(null), { status: 'unread' });
  assert.deepEqual(useTaxFrom({}), { status: 'unread' });
});

test('rows follow the Tax Center: what the stock cost, by place, ready to copy', () => {
  const step = useTaxFrom(USE);
  assert.equal(step.status, 'owed');
  assert.deepEqual(step.rows, [
    { code: '000', name: 'Georgia', rate: 0.04, taxable: 19500, due: 780, copy: '195.00' },
    { code: '060', name: 'Fulton', rate: 0.0375, taxable: 19500, due: 731, copy: '195.00' },
  ]);
  assert.equal(step.tax, 1511);
  assert.equal(step.cost, 19500);
  assert.equal(step.noCost, 0);
});

test('a month with two local rates gets a row for each', () => {
  const step = useTaxFrom({ ...USE, jurisdictions: [USE.jurisdictions[0], { ...USE.jurisdictions[0], rate_bps: 300, taxable_cents: 100, tax_cents: 3 }] });
  assert.deepEqual(step.rows.map((r) => r.rate), [0.04, 0.0375, 0.03]);
});

test('each item says what, why and what it cost, with fallbacks for missing words', () => {
  const [lamp, pillows] = useTaxFrom(USE).items;
  assert.deepEqual(lamp, { day: '2026-11-10', title: 'Brass Table Lamp', quantity: 1, why: 'For the store', note: 'Lamp for the office', cost: 6500 });
  assert.equal(pillows.why, 'Given away');
  assert.equal(shortDay(lamp.day), 'Nov 10');
  const bare = useTaxFrom({ ...USE, items: [{ ...USE.items[0], title: '', reason: null, purpose: 'something_new' }] }).items[0];
  assert.equal(bare.title, 'An item');
  assert.equal(bare.note, '');
  assert.equal(bare.why, 'Taken out');
});

test('items with no cost on record are counted for the warning', () => {
  assert.equal(useTaxFrom({ ...USE, cost_missing: [USE.items[0]] }).noCost, 1);
});

test('an answer in the wrong shape is unread, never a throw or a smaller total', () => {
  const broken = [
    { ...USE, jurisdictions: undefined },
    { ...USE, jurisdictions: [] },
    { ...USE, local: USE.jurisdictions[0], jurisdictions: undefined },
    { ...USE, state: null },
    { ...USE, state: { ...USE.state, tax_cents: '780' } },
    { ...USE, tax_cents: 'lots' },
    { ...USE, tax_cents: -1 },
    { ...USE, cost_missing: undefined },
    { ...USE, items: [{ ...USE.items[0], cost_cents: '65' }] },
    { ...USE, items: [{ ...USE.items[0], quantity: 0 }] },
    { ...USE, items: [{ ...USE.items[0], posted_on: 'Nov 10' }] },
    { ...USE, items: [null] },
  ];
  for (const use of broken) assert.deepEqual(useTaxFrom(use), { status: 'unread' }, JSON.stringify(use).slice(0, 80));
});

test('reading: not connected, unread on a failure, else what the books say', async () => {
  assert.deepEqual(await monthUseTax(null), { status: 'not_connected' });
  assert.deepEqual(await monthUseTax(async () => { throw new Error('Medusa can’t be reached right now.'); }), { status: 'unread' });
  assert.deepEqual(await monthUseTax(async () => ({ worksheet: {} })), { status: 'unread' });
  assert.equal((await monthUseTax(async () => ({ worksheet: { use_tax: USE } }))).status, 'owed');
});

test('use tax adds to line 8 and what is due, never to vendor’s compensation', () => {
  const g = gtcReturn({ totalSales: 3797500, exempt: 100000, collected: 286786, counties: [{ name: 'Fulton', code: '060', rate: 0.0375, taxable: 3697500 }] });
  const t = withUseTax(g, useTaxCents(useTaxFrom(USE)));
  assert.equal(t.line5, 1511);
  assert.equal(t.line8, g.line4 + 1511);
  assert.equal(t.pay, g.pay + 1511);
  for (const odd of [null, -5, '1511', 12.5]) assert.deepEqual(withUseTax(g, odd), { line5: 0, line8: g.line4, pay: g.pay });
  assert.equal(useTaxCents({ status: 'unread' }), 0);
  assert.equal(useTaxCents(null), 0);
});

test('the emails say the page adds any use tax', () => {
  const f = { month: '2026-11', ret: { pay: 278182, comp: 8604 }, notes: [] };
  for (const mail of [readyEmail(f, { link: 'https://example.com' }), reminderEmail(f, { link: 'https://example.com', daysLeft: 3 })]) {
    assert.ok(mail.text.includes(USE_TAX_LINE));
    assert.ok(mail.html.includes('Plus any use tax'));
  }
});
