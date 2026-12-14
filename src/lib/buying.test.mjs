import assert from 'node:assert/strict';
import test from 'node:test';
import { draftChanges, promise, stockNote, toBuySummary, underMinimum } from './buying.ts';

const NOW = new Date('2026-12-10T17:00:00Z');
const special = (over = {}) => ({ title: 'Cass Chair', sold_at: '2026-12-01T17:00:00Z', promise_date: null, needs_po: 1, ...over });
const vendor = (over = {}) => ({
  items: 0, units: 0, out_of_stock: 0, total_cents: 0, unpriced: 0, below_minimum: false, minimum_order_cents: null, specials: [], drafts: [], top: [], ...over,
});
const sum = (over) => toBuySummary({ stock: { from: 'ledger', as_of: null }, vendors: [], unplaced: [], ...over }, NOW);

test('a promise says how late it is in words', () => {
  assert.deepEqual(promise(special({ promise_date: '2026-12-08' }), NOW), { text: 'promised Tue, Dec 8, 2 days late', late: true });
  assert.deepEqual(promise(special({ promise_date: '2026-12-09' }), NOW), { text: 'promised Wed, Dec 9, 1 day late', late: true });
  assert.deepEqual(promise(special({ promise_date: '2026-12-10' }), NOW), { text: 'promised Thu, Dec 10', late: false });
  assert.deepEqual(promise(special(), NOW), { text: 'sold Tue, Dec 1', late: false });
});

test('it says nothing is left to buy only when nothing is', () => {
  assert.match(sum({}).empty.text, /sold at least twice/);
  assert.equal(sum({ stock: { from: null, as_of: null } }).empty.title, 'No special orders to buy');
  // A paid order with no vendor yet is still to buy, counted or not.
  assert.equal(sum({ unplaced: [special()] }).empty, null);
  assert.equal(sum({ stock: { from: null, as_of: null }, unplaced: [special()] }).empty, null);
  assert.equal(sum({ vendors: [vendor({ items: 1 })] }).empty, null);
});

test("it says when the stock counts were read, and when they've gone old", () => {
  const from = (over) => stockNote({ stock: { from: 'shopify', as_of: '2026-12-10T07:04:00Z', ...over } }, NOW);
  assert.equal(stockNote({ stock: { from: 'ledger', as_of: null } }, NOW), null);
  assert.deepEqual(from({}), { text: 'Stock counts as of Thu, Dec 10, 2:04 AM.', old: false });
  // Last night's, read late that evening, and the night before's, read the next morning.
  const read = (now) => stockNote({ stock: { from: 'shopify', as_of: '2026-12-10T07:04:00Z' } }, new Date(now)).old;
  assert.equal(read('2026-12-11T04:00:00Z'), false);
  assert.equal(read('2026-12-11T14:00:00Z'), true);
  assert.match(from({ as_of: '2026-12-08T07:04:00Z' }).text, /Tue, Dec 8, 2:04 AM.*hasn't finished.*Run it in Medusa, under Settings\./);
  assert.match(from({ from: null, as_of: null }).text, /no stock counts yet/);
});

test('the numbers add up every vendor, and the soonest promise counts orders with no vendor', () => {
  const all = sum({
    vendors: [
      vendor({ items: 2, total_cents: 5000, out_of_stock: 1, unpriced: 1, specials: [special({ promise_date: '2026-12-18' }), special()] }),
      vendor({ items: 1, total_cents: 700, out_of_stock: 1 }),
      vendor({ specials: [special()] }),
    ],
    unplaced: [special({ promise_date: '2026-12-08' })],
  });
  assert.deepEqual({ ...all, soonest: all.soonest.text }, {
    specials: 4, soonest: 'promised Tue, Dec 8, 2 days late', ordering: 2, total_cents: 5700, out_of_stock: 2, unpriced: 1, empty: null,
  });
  assert.equal(sum({ unplaced: [special()] }).soonest, null);
});

test('an order under a minimum says by how much', () => {
  assert.equal(underMinimum({ below_minimum: true, minimum_order_cents: 50_000, total_cents: 42_000 }), 8_000);
  assert.equal(underMinimum({ below_minimum: false, minimum_order_cents: 50_000, total_cents: 60_000 }), 0);
  assert.equal(underMinimum({ below_minimum: false, minimum_order_cents: null, total_cents: 10 }), 0);
});

test('a draft knows what was typed and not saved', () => {
  const saved = [{ id: 'a', q: 2, c: 41_250 }, { id: 'b', q: 5, c: 650 }];
  const typed = (over) => (id) => ({ a: { units: '2', cost: '412.50' }, b: { units: '5', cost: '6.50' }, ...over })[id];
  assert.deepEqual(draftChanges(saved, typed({})), []);
  assert.deepEqual(draftChanges(saved, typed({ a: { units: '3', cost: '$412.50' } })), [{ id: 'a', quantity_ordered: 3, unit_cost_cents: 41_250 }]);
  assert.deepEqual(draftChanges(saved, typed({ b: { units: '0', cost: '6.50' } })), [{ id: 'b', remove: true }]);
  assert.deepEqual(draftChanges(saved, typed({ b: { units: '5', cost: '7' } })), [{ id: 'b', quantity_ordered: 5, unit_cost_cents: 700 }]);
});
