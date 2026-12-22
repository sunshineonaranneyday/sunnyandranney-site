import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, beforeEach, describe, it } from 'node:test';
import { Miniflare } from 'miniflare';
import { buildPortalOrder, ordersInPortal, readPortalOrder, sendPortalOrder } from './orders.mjs';

const mfs = [];
after(() => Promise.all(mfs.map((m) => m.dispose())));
let count = 0;
async function createD1() {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: { DB: `portal-orders-${count++}` } });
  mfs.push(mf);
  const db = await mf.getD1Database('DB');
  const sql = readFileSync(new URL('../../../migrations/0018_vendor_portal_orders.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  await db.exec(sql.replace(/\s+/g, ' ').trim());
  return db;
}

const line = (n, extra = {}) => ({
  id: `poln_${n}`,
  position: n - 1,
  title: 'Trafton Chair',
  vendor_sku: 'C10HB',
  quantity: 1,
  unit_cost_cents: 39400,
  cover: '20222',
  cover_name: 'Denim',
  sidemark: `Ann Lee, receipt IS-00000${n}`,
  note: n === 1 ? 'Nailhead trim' : null,
  ...extra,
});
const orderOf = (lines, status = 'draft', code = 'BHF') => ({
  purchase_order: { id: 'po_1', display_number: 'PO-0007', status, vendor: { id: 'ven_best', name: 'Best', code } },
  lines,
});
const LOGIN = { username: 'dealer', password: 'secret' };

/** A stand-in for the browser worker: it remembers what it was sent and answers like Best. */
function fakeCart({ failOn } = {}) {
  const calls = [];
  let next = 2970300;
  return {
    calls,
    async bestQuote(login, order) {
      calls.push(['quote', login, order]);
      const quote = order.quote ?? String(next++);
      const added = [];
      for (const l of order.lines) {
        if (l.sku === failOn) return { ok: false, error: `Item ${l.sku} is not valid`, portal: true, quote, added };
        added.push({ id: l.id, best_price_cents: 39400, quote });
      }
      return { ok: true, result: { quote, customer: '12388', added } };
    },
    async bestRelease(login, quote) {
      calls.push(['release', login, quote]);
      return { ok: true, result: { quote, released_to: 'HOWARD, JAMIE' } };
    },
  };
}

describe('Best orders go in through the dealer cart', () => {
  let db;
  beforeEach(async () => {
    db = await createD1();
  });

  it('only for vendors ordered through their portal', () => {
    assert.equal(ordersInPortal('BHF'), true);
    assert.equal(ordersInPortal('FAIRE'), false);
    assert.equal(ordersInPortal(null), false);
  });

  it('builds a paid special order into a quote, with Best’s price for each line', async () => {
    const cart = fakeCart();
    const { row } = await buildPortalOrder(db, 'po_1', { readOrder: async () => orderOf([line(1)]), login: async () => LOGIN, cart });
    assert.equal(row.status, 'in_cart');
    assert.equal(row.quote_number, '2970300');
    assert.deepEqual(row.lines, [{ id: 'poln_1', best_price_cents: 39400 }]);
    const [, login, sent] = cart.calls[0];
    assert.deepEqual(login, LOGIN);
    assert.deepEqual(sent, { quote: null, display: 'PO-0007', lines: [{ id: 'poln_1', position: 0, sku: 'C10HB', quantity: 1, cover: '20222', sidemark: 'Ann Lee, receipt IS-000001', notes: 'Nailhead trim' }] });
  });

  it('adds the next sale’s line to the same quote, and sends only what’s new', async () => {
    const cart = fakeCart();
    let lines = [line(1)];
    const parts = { readOrder: async () => orderOf(lines), login: async () => LOGIN, cart };
    await buildPortalOrder(db, 'po_1', parts);
    lines = [line(1), line(2)];
    const { row } = await buildPortalOrder(db, 'po_1', parts);
    assert.equal(row.quote_number, '2970300');
    assert.deepEqual(row.lines.map((l) => l.id), ['poln_1', 'poln_2']);
    assert.deepEqual(cart.calls[1][2].quote, '2970300');
    assert.deepEqual(cart.calls[1][2].lines.map((l) => l.id), ['poln_2']);
  });

  it('picks up a sale that lands while a build is running', async () => {
    const cart = fakeCart();
    let reads = 0;
    const parts = { readOrder: async () => orderOf(++reads === 1 ? [line(1)] : [line(1), line(2)]), login: async () => LOGIN, cart };
    const { row } = await buildPortalOrder(db, 'po_1', parts);
    assert.deepEqual(row.lines.map((l) => l.id), ['poln_1', 'poln_2']);
    assert.equal(cart.calls.length, 2);
  });

  it('keeps the quote and the lines that made it when Best turns one down, and says what Best said', async () => {
    const cart = fakeCart({ failOn: 'C99' });
    const { row } = await buildPortalOrder(db, 'po_1', { readOrder: async () => orderOf([line(1), line(2, { vendor_sku: 'C99' })]), login: async () => LOGIN, cart });
    assert.equal(row.status, 'failed');
    assert.equal(row.quote_number, '2970300');
    assert.equal(row.note, 'Item C99 is not valid');
    assert.deepEqual(row.lines.map((l) => l.id), ['poln_1']);
  });

  it('waits for a password before it tries, and leaves non-portal vendors and sent POs alone', async () => {
    const cart = fakeCart();
    const { row } = await buildPortalOrder(db, 'po_1', { readOrder: async () => orderOf([line(1)]), login: async () => null, cart });
    assert.equal(row.status, 'failed');
    assert.match(row.note, /Save Best’s dealer password on Admin > Vendors/);
    assert.match((await buildPortalOrder(db, 'po_1', { readOrder: async () => orderOf([line(1)], 'draft', 'FAIRE'), login: async () => LOGIN, cart })).skipped, /isn’t ordered/);
    assert.match((await buildPortalOrder(db, 'po_1', { readOrder: async () => orderOf([line(1)], 'ordered'), login: async () => LOGIN, cart })).skipped, /isn’t a draft/);
    assert.equal(cart.calls.length, 0);
  });

  it('doesn’t start a second build while one is running, but does once that one has died', async () => {
    const cart = fakeCart();
    const parts = { readOrder: async () => orderOf([line(1)]), login: async () => LOGIN, cart };
    await db.prepare("INSERT INTO vendor_portal_orders (purchase_order_id, vendor_id, status, lines, updated_at) VALUES ('po_1', 'ven_best', 'building', '[]', ?)").bind('2026-12-21T10:00:00.000Z').run();
    assert.equal((await buildPortalOrder(db, 'po_1', parts, () => new Date('2026-12-21T10:02:00Z'))).busy, true);
    assert.equal((await buildPortalOrder(db, 'po_1', parts, () => new Date('2026-12-21T10:06:00Z'))).row.status, 'in_cart');
  });

  it('sends: releases the quote to Best’s rep, then marks the PO ordered with the quote number', async () => {
    const cart = fakeCart();
    const marked = [];
    const parts = { readOrder: async () => orderOf([line(1)]), login: async () => LOGIN, cart, markOrdered: async (...args) => marked.push(args) };
    await buildPortalOrder(db, 'po_1', parts);
    const sent = await sendPortalOrder(db, 'po_1', 'buyer@store', parts);
    assert.equal(sent.ok, true);
    assert.equal(sent.row.status, 'released');
    assert.equal(sent.row.released_to, 'HOWARD, JAMIE');
    assert.deepEqual(marked, [['po_1', 'Best quote 2970300', 'buyer@store']]);
    assert.equal((await readPortalOrder(db, 'po_1')).released_by, 'buyer@store');
  });

  it('won’t send a quote missing a line of the PO', async () => {
    const cart = fakeCart();
    let lines = [line(1)];
    const parts = { readOrder: async () => orderOf(lines), login: async () => LOGIN, cart, markOrdered: async () => {} };
    await buildPortalOrder(db, 'po_1', parts);
    lines = [line(1), line(2)];
    const sent = await sendPortalOrder(db, 'po_1', 'buyer@store', parts);
    assert.equal(sent.ok, false);
    assert.match(sent.error, /1 line isn’t on the quote yet/);
    assert.equal(cart.calls.filter(([what]) => what === 'release').length, 0);
  });

  it('says Best has it when the PO can’t be marked ordered after the release', async () => {
    const cart = fakeCart();
    const parts = { readOrder: async () => orderOf([line(1)]), login: async () => LOGIN, cart, markOrdered: async () => { throw new Error('Medusa is down'); } };
    await buildPortalOrder(db, 'po_1', parts);
    const sent = await sendPortalOrder(db, 'po_1', 'buyer@store', parts);
    assert.equal(sent.ok, false);
    assert.match(sent.error, /Best has it: quote 2970300 went to HOWARD, JAMIE.*Ordered another way/);
    assert.equal((await readPortalOrder(db, 'po_1')).status, 'released');
  });
});
