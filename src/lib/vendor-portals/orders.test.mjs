import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, beforeEach, describe, it } from 'node:test';
import { Miniflare } from 'miniflare';
import {
  buildPortalOrder,
  cartStatus,
  cartsNeedingABuyer,
  dropPortalOrder,
  lineStates,
  markAddedByHand,
  ordersInPortal,
  readPortalOrder,
  sendPortalOrder,
  withCover,
} from './orders.mjs';

const mfs = [];
after(() => Promise.all(mfs.map((m) => m.dispose())));
let count = 0;
async function createD1() {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: { DB: `portal-orders-${count++}` } });
  mfs.push(mf);
  const db = await mf.getD1Database('DB');
  for (const file of ['0018_vendor_portal_orders.sql', '0019_vendor_portal_claims.sql']) {
    const sql = readFileSync(new URL(`../../../migrations/${file}`, import.meta.url), 'utf8').replace(/--.*$/gm, '');
    for (const statement of sql.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)) await db.exec(statement);
  }
  return db;
}

const line = (n, extra = {}) => ({
  id: `poln_${n}`,
  position: n,
  title: 'Trafton Chair',
  vendor_sku: 'C10HB',
  category: 'Chairs',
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

/** A stand-in for the browser worker over a cart kept by mark, the way Best keeps it: what's on each quote, and every call. */
function fakeCart({ turnDown = () => null, release = null } = {}) {
  const calls = [];
  const quotes = new Map();
  let next = 2970300;
  return {
    calls,
    quotes,
    async bestQuote(login, order) {
      calls.push(['quote', login, order]);
      const quote = order.quote ?? String(next++);
      if (!quotes.has(quote)) quotes.set(quote, new Map());
      const cart = quotes.get(quote);
      const removed = [];
      for (const gone of order.remove ?? []) {
        cart.delete(`${order.display}-${gone.position}`);
        removed.push(gone.id);
      }
      const added = [];
      const rejected = [];
      for (const l of order.lines) {
        const error = turnDown(l);
        if (error) rejected.push({ id: l.id, error });
        else {
          cart.set(`${order.display}-${l.position}`, l);
          added.push({ id: l.id, best_price_cents: 39400 });
        }
      }
      return { ok: true, result: { quote, customer: '12388', added, removed, rejected } };
    },
    async bestRelease(login, quote) {
      calls.push(['release', login, quote]);
      return release ? release(quote) : { ok: true, result: { quote, released_to: 'HOWARD, JAMIE' } };
    },
    async bestDelete(login, quote) {
      calls.push(['delete', login, quote]);
      quotes.delete(quote);
      return { ok: true, result: { quote, deleted: true } };
    },
  };
}
const releases = (cart) => cart.calls.filter(([what]) => what === 'release').length;

describe('Best orders go in through the dealer cart', () => {
  let db;
  let lines;
  let cart;
  let marked;
  let parts;
  beforeEach(async () => {
    db = await createD1();
    lines = [line(1)];
    cart = fakeCart();
    marked = [];
    parts = {
      readOrder: async () => orderOf(lines),
      login: async () => LOGIN,
      cart,
      markOrdered: async (...args) => {
        marked.push(args);
        return { moved: [] };
      },
      cancelOrder: async (...args) => marked.push(['cancel', ...args]),
    };
  });

  it('only for vendors ordered through their portal', () => {
    assert.equal(ordersInPortal('BHF'), true);
    assert.equal(ordersInPortal('FAIRE'), false);
    assert.equal(ordersInPortal(null), false);
  });

  it('builds a paid special order into a quote, saving exactly what was sent for each line', async () => {
    const { row } = await buildPortalOrder(db, 'po_1', parts);
    assert.equal(row.status, 'in_cart');
    assert.equal(row.quote_number, '2970300');
    const [, login, sent] = cart.calls[0];
    assert.deepEqual(login, LOGIN);
    const spec = { position: 1, sku: 'C10HB', type: 'CH', quantity: 1, cover: '20222', sidemark: 'Ann Lee, receipt IS-000001', notes: 'Nailhead trim' };
    assert.deepEqual(sent, { quote: null, display: 'PO-0007', remove: [], lines: [{ id: 'poln_1', ...spec }] });
    assert.deepEqual((await readPortalOrder(db, 'po_1')).lines, [{ id: 'poln_1', best_price_cents: 39400, sent: spec }]);
  });

  it('adds the next sale’s line to the same quote, and sends only what’s new', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    lines = [line(1), line(2)];
    const { row } = await buildPortalOrder(db, 'po_1', parts);
    assert.equal(row.quote_number, '2970300');
    assert.deepEqual(row.lines.map((l) => l.id), ['poln_1', 'poln_2']);
    assert.equal(cart.calls[1][2].quote, '2970300');
    assert.deepEqual(cart.calls[1][2].lines.map((l) => l.id), ['poln_2']);
  });

  it('a quantity changed after the build: the page says so, Send refuses, and the next build puts the line on again at 3', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    lines = [line(1, { quantity: 3 })];
    let row = await readPortalOrder(db, 'po_1');
    assert.equal(lineStates(orderOf(lines), row).states.get('poln_1').state, 'changed');
    assert.equal(cartStatus(orderOf(lines), row).action, 'update');
    assert.match(cartStatus(orderOf(lines), row).text, /1 line changed since it was added/);
    const refused = await sendPortalOrder(db, 'po_1', 'buyer@store', parts);
    assert.match(refused.error, /doesn’t match the PO yet: 1 line of the PO isn’t on it as the PO has it/);
    assert.equal(releases(cart), 0);
    ({ row } = await buildPortalOrder(db, 'po_1', parts));
    assert.deepEqual(cart.calls[1][2].remove, [{ id: 'poln_1', position: 1 }]);
    assert.equal(cart.quotes.get('2970300').get('PO-0007-1').quantity, 3);
    assert.equal(cartStatus(orderOf(lines), row).action, 'send');
  });

  it('a line set to 0 after the build comes off the quote before anything is sent', async () => {
    lines = [line(1), line(2)];
    await buildPortalOrder(db, 'po_1', parts);
    lines = [line(1), line(2, { quantity: 0 })];
    const row = await readPortalOrder(db, 'po_1');
    assert.match(cartStatus(orderOf(lines), row).text, /1 the PO dropped to take off/);
    assert.match((await sendPortalOrder(db, 'po_1', 'buyer@store', parts)).error, /1 line the PO dropped is still on it/);
    await buildPortalOrder(db, 'po_1', parts);
    assert.deepEqual([...cart.quotes.get('2970300').keys()], ['PO-0007-1']);
    assert.equal((await sendPortalOrder(db, 'po_1', 'buyer@store', parts)).ok, true);
    assert.deepEqual(marked, [['po_1', 'Best quote 2970300', 'buyer@store', ['poln_1']]]);
  });

  it('two sales landing at once start one build: the second is told it’s busy', async () => {
    let letGo;
    const held = new Promise((resolve) => (letGo = resolve));
    const slow = { ...parts, cart: { ...cart, bestQuote: async (...args) => (await held, cart.bestQuote(...args)) } };
    const first = buildPortalOrder(db, 'po_1', slow);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await buildPortalOrder(db, 'po_1', slow);
    assert.equal(second.busy, true);
    letGo();
    assert.equal((await first).row.status, 'in_cart');
    assert.equal(cart.calls.filter(([what]) => what === 'quote').length, 1);
  });

  it('a sale landing during a send waits, can’t overwrite the release, and only the quote’s lines are marked ordered', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    let letGo;
    const held = new Promise((resolve) => (letGo = resolve));
    const sending = sendPortalOrder(db, 'po_1', 'buyer@store', { ...parts, cart: { ...cart, bestRelease: async (...args) => (await held, cart.bestRelease(...args)) } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    lines = [line(1), line(2)];
    assert.equal((await buildPortalOrder(db, 'po_1', parts)).busy, true);
    letGo();
    assert.equal((await sending).ok, true);
    assert.equal((await readPortalOrder(db, 'po_1')).status, 'released');
    assert.deepEqual(marked, [['po_1', 'Best quote 2970300', 'buyer@store', ['poln_1']]]);
  });

  it('picks up a sale that lands while a build is running', async () => {
    let reads = 0;
    const { row } = await buildPortalOrder(db, 'po_1', { ...parts, readOrder: async () => orderOf(++reads === 1 ? [line(1)] : [line(1), line(2)]) });
    assert.deepEqual(row.lines.map((l) => l.id), ['poln_1', 'poln_2']);
    assert.equal(cart.calls.length, 2);
  });

  it('when Best turns one line down, the rest go on and the reason stays beside that line', async () => {
    cart = fakeCart({ turnDown: (l) => (l.cover === '99999' ? 'Best turned down C10HB in cover 99999: Fabric 99999 is invalid for this item.' : null) });
    lines = [line(1), line(2, { cover: '99999' }), line(3)];
    const { row } = await buildPortalOrder(db, 'po_1', { ...parts, cart });
    assert.equal(row.status, 'failed');
    assert.deepEqual(row.lines.map((l) => l.id), ['poln_1', 'poln_3']);
    assert.equal(cart.calls.length, 1, 'a line turned down isn’t tried again in the same build');
    const { states } = lineStates(orderOf(lines), row);
    assert.equal(states.get('poln_2').state, 'rejected');
    assert.match(states.get('poln_2').error, /Fabric 99999 is invalid/);
    assert.match(cartStatus(orderOf(lines), row).text, /quote 2970300 has 2 lines; 1 Best turned down/);
    // The buyer types the right cover: the line goes on.
    lines = [line(1), line(2), line(3)];
    const fixed = await buildPortalOrder(db, 'po_1', { ...parts, cart });
    assert.equal(fixed.row.status, 'in_cart');
    assert.deepEqual(fixed.row.rejected, []);
  });

  it('a kind of piece the admin hasn’t been shown waits for the buyer, who adds it by hand', async () => {
    lines = [line(1), line(2, { title: 'Hayes Sofa', vendor_sku: 'S45E', category: 'Sofas' })];
    let { row } = await buildPortalOrder(db, 'po_1', parts);
    assert.deepEqual(cart.calls[0][2].lines.map((l) => l.id), ['poln_1']);
    const { states } = lineStates(orderOf(lines), row);
    assert.match(states.get('poln_2').error, /Hayes Sofa is filed under Sofas in Best’s catalog.*only knows how Best’s cart takes Chairs so far.*PO-0007-2 in its Cust P\.O\. box/);
    assert.match((await sendPortalOrder(db, 'po_1', 'b', parts)).error, /1 line of the PO isn’t on it/);
    assert.equal((await markAddedByHand(db, 'po_1', 'poln_2', parts)).ok, true);
    row = await readPortalOrder(db, 'po_1');
    assert.equal(row.status, 'in_cart');
    assert.equal(lineStates(orderOf(lines), row).states.get('poln_2').by_hand, true);
    assert.equal(cartStatus(orderOf(lines), row).action, 'send');
    assert.equal((await sendPortalOrder(db, 'po_1', 'b', parts)).ok, true);
  });

  it('a build that died after Best made the quote leaves no quote number here; the next build sends no quote, so Best’s cart is searched by description', async () => {
    const dying = { ...parts, cart: { ...cart, bestQuote: async () => { throw new Error('connection reset'); } } };
    const { row } = await buildPortalOrder(db, 'po_1', dying);
    assert.equal(row.status, 'failed');
    assert.match(row.note, /Best’s portal couldn’t be reached/);
    await buildPortalOrder(db, 'po_1', parts);
    assert.equal(cart.calls[0][2].quote, null);
  });

  it('waits for a password before it tries, and leaves non-portal vendors and sent POs alone', async () => {
    const { row } = await buildPortalOrder(db, 'po_1', { ...parts, login: async () => null });
    assert.equal(row.status, 'failed');
    assert.match(row.note, /Save Best’s dealer password on Admin > Vendors/);
    assert.match((await buildPortalOrder(db, 'po_1', { ...parts, readOrder: async () => orderOf([line(1)], 'draft', 'FAIRE') })).skipped, /isn’t ordered/);
    assert.match((await buildPortalOrder(db, 'po_1', { ...parts, readOrder: async () => orderOf([line(1)], 'ordered') })).skipped, /isn’t a draft/);
    assert.equal(cart.calls.length, 0);
  });

  it('doesn’t start a second build while one is running, but does once that one has died', async () => {
    await db.prepare("INSERT INTO vendor_portal_orders (purchase_order_id, vendor_id, status, lines, claim, updated_at) VALUES ('po_1', 'ven_best', 'building', '[]', 'x', ?)").bind('2026-12-21T10:00:00.000Z').run();
    assert.equal((await buildPortalOrder(db, 'po_1', parts, () => new Date('2026-12-21T10:02:00Z'))).busy, true);
    assert.equal(cartStatus(orderOf(lines), await readPortalOrder(db, 'po_1'), new Date('2026-12-21T10:02:00Z')).busy, true);
    assert.equal((await buildPortalOrder(db, 'po_1', parts, () => new Date('2026-12-21T10:11:00Z'))).row.status, 'in_cart');
  });

  it('sends: releases the quote to Best’s rep, then marks only its lines ordered with the quote number', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    const sent = await sendPortalOrder(db, 'po_1', 'buyer@store', parts);
    assert.equal(sent.ok, true);
    assert.equal(sent.row.status, 'released');
    assert.equal(sent.row.released_to, 'HOWARD, JAMIE');
    assert.deepEqual(marked, [['po_1', 'Best quote 2970300', 'buyer@store', ['poln_1']]]);
    assert.equal((await readPortalOrder(db, 'po_1')).released_by, 'buyer@store');
  });

  it('when Best has it but the PO can’t be marked, the page says so and its main button marks it', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    const failing = { ...parts, markOrdered: async () => { throw new Error('Medusa is down'); } };
    const sent = await sendPortalOrder(db, 'po_1', 'buyer@store', failing);
    assert.equal(sent.ok, false);
    assert.match(sent.error, /Best has it: quote 2970300 went to HOWARD, JAMIE.*Press Mark it ordered/);
    const row = await readPortalOrder(db, 'po_1');
    assert.equal(row.status, 'released');
    const status = cartStatus(orderOf(lines), row);
    assert.equal(status.action, 'mark');
    assert.match(status.text, /isn’t marked ordered yet.*Medusa is down/);
    assert.equal((await sendPortalOrder(db, 'po_1', 'buyer@store', parts)).ok, true);
    assert.equal(releases(cart), 1, 'marking it again never releases again');
    assert.equal((await readPortalOrder(db, 'po_1')).note, null);
  });

  it('a release with no clear answer is saved as unsure; the next Send checks first', async () => {
    let answer = { ok: false, error: 'Best’s portal couldn’t be reached. Try again in a minute.', portal: false, unsure: true };
    cart = fakeCart({ release: (quote) => answer ?? { ok: true, result: { quote, released_to: 'HOWARD, JAMIE' } } });
    parts = { ...parts, cart };
    await buildPortalOrder(db, 'po_1', parts);
    const sent = await sendPortalOrder(db, 'po_1', 'buyer@store', parts);
    assert.match(sent.error, /didn’t answer clearly whether it released quote 2970300. Check Best’s cart/);
    const row = await readPortalOrder(db, 'po_1');
    assert.equal(row.status, 'unsure');
    assert.equal(cartStatus(orderOf(lines), row).problem, true);
    assert.match((await buildPortalOrder(db, 'po_1', parts)).skipped, /may already have quote 2970300/);
    assert.match((await dropPortalOrder(db, 'po_1', 'b', 'cancel', parts)).error, /may already have quote 2970300 as an order/);
    answer = null;
    assert.equal((await sendPortalOrder(db, 'po_1', 'buyer@store', parts)).ok, true);
  });

  it('Cancel draft deletes the quote in Best’s cart first, then cancels the PO', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    const dropped = await dropPortalOrder(db, 'po_1', 'buyer@store', 'cancel', parts);
    assert.deepEqual(dropped, { ok: true, deleted: '2970300' });
    assert.deepEqual(cart.calls.at(-1), ['delete', LOGIN, '2970300']);
    assert.deepEqual(marked, [['cancel', 'po_1', 'buyer@store']]);
    const row = await readPortalOrder(db, 'po_1');
    assert.equal(row.status, 'deleted');
    assert.match(row.note, /Quote 2970300 was deleted from Best’s cart/);
  });

  it('Ordered another way deletes the quote too; when the delete fails, nothing changes and the quote is named', async () => {
    await buildPortalOrder(db, 'po_1', parts);
    const failing = { ...parts, cart: { ...cart, bestDelete: async () => ({ ok: false, error: 'Best still shows quote 2970300 after Delete Quote.' }) } };
    const dropped = await dropPortalOrder(db, 'po_1', 'buyer@store', 'ordered', failing);
    assert.match(dropped.error, /Quote 2970300 couldn’t be deleted from Best’s cart, so this PO wasn’t changed/);
    assert.deepEqual(marked, []);
    assert.equal((await readPortalOrder(db, 'po_1')).status, 'in_cart');
    assert.equal((await dropPortalOrder(db, 'po_1', 'buyer@store', 'ordered', parts)).ok, true);
    assert.deepEqual(marked, [['po_1', null, 'buyer@store']]);
  });

  it('a PO no longer a draft never tells the buyer to press Send', () => {
    const row = { status: 'in_cart', quote_number: '2970300', lines: [], rejected: [], note: null, updated_at: '2026-12-21T10:00:00Z' };
    const status = cartStatus(orderOf([line(1)], 'ordered'), row);
    assert.equal(status.action, null);
    assert.doesNotMatch(status.text, /Send to Best/);
    assert.match(status.text, /Delete quote 2970300 there so it isn’t ordered twice/);
  });

  it('a failed send shows Best’s reason in the box, not “has every line”', async () => {
    cart = fakeCart({ release: () => ({ ok: false, error: 'Best didn’t release quote 2970300; it’s still in the cart. Try Send again.', portal: true }) });
    parts = { ...parts, cart };
    await buildPortalOrder(db, 'po_1', parts);
    await sendPortalOrder(db, 'po_1', 'b', parts);
    const status = cartStatus(orderOf(lines), await readPortalOrder(db, 'po_1'));
    assert.match(status.text, /Best didn’t release quote 2970300/);
    assert.equal(status.problem, true);
  });

  it('lists the POs whose cart needs a buyer', async () => {
    await buildPortalOrder(db, 'po_1', { ...parts, login: async () => null });
    assert.deepEqual((await cartsNeedingABuyer(db)).map((r) => [r.purchase_order_id, r.status]), [['po_1', 'failed']]);
  });

  it('sets a cover in a line’s vendor words the way Medusa reads it back', () => {
    assert.equal(withCover('Honey Birch', '20222'), 'Honey Birch · Cover 20222');
    assert.equal(withCover('Honey Birch · Cover 20122B', '22911'), 'Honey Birch · Cover 22911');
    assert.equal(withCover(null, '23007a'), 'Cover 23007A');
    assert.equal(withCover('x', 'denim'), null);
  });
});
