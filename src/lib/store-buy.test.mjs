import assert from 'node:assert/strict';
import test from 'node:test';
import { cents, marginWords, money, sumWords, sums, titled } from './store-buy.mjs';

test('reads dollars the way people type them, and nothing else', () => {
  assert.equal(cents('12.99'), 1299);
  assert.equal(cents('$1,234.5'), 123450);
  assert.equal(cents(' 34 '), 3400);
  assert.equal(cents('0'), 0);
  for (const bad of ['12.999', '', 'abc', '-3', '1.2.3', null]) assert.equal(cents(bad), null, String(bad));
  assert.equal(money(123450), '$1,234.50');
});

test('puts the store code at the end once, whatever the code holds', () => {
  assert.equal(titled('Sherpa throw  blanket ', 'RSS'), 'Sherpa throw blanket - RSS');
  assert.equal(titled('Sherpa throw - rss', 'RSS'), 'Sherpa throw - rss');
  assert.equal(titled('Sherpa throw – RSS', 'RSS'), 'Sherpa throw – RSS');
  assert.equal(titled('Basket', 'T.J+'), 'Basket - T.J+');
  assert.equal(titled('Basket - T.J+', 'T.J+'), 'Basket - T.J+');
  assert.equal(titled('Basket', ''), 'Basket');
  assert.equal(titled('  ', 'RSS'), '');
});

test('margin and totals, a free item counted but with no margin', () => {
  assert.equal(marginWords(1299, 3400), '2.6× cost, 62% margin');
  assert.equal(marginWords(0, 3400), '');
  const total = sums([
    { units: 6, cost: 1299, price: 3400 },
    { units: 2, cost: 0, price: 500 },
    { units: 1, cost: null, price: 900 },
    { units: 0, cost: 100, price: 900 },
  ]);
  assert.deepEqual(total, { units: 8, paid: 7794, sells: 21400 });
  assert.equal(sumWords(total), '8 items · paid $77.94 · sells for $214.00');
  assert.equal(sumWords(sums([])), '');
});
