import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { chromium } from 'playwright';
import { bestProductType, buildBestQuote, deleteBestQuote, fitSidemark, holdsWhole, linePo, releaseBestQuote, ReleaseUnsure, signInToBest } from './best-order.mjs';
import { startBestStandin } from './best-portal-standin.mjs';

const line = (n, extra = {}) => ({ id: `poln_${n}`, position: n, sku: 'C10HB', type: 'CH', quantity: 1, cover: '20222', sidemark: `Ann Lee, receipt IS-00000${n}`, ...extra });
const ORDER = {
  quote: null,
  display: 'PO-0007',
  lines: [line(1, { notes: 'Nailhead trim' }), line(2, { sku: 'S45E', quantity: 2, cover: '23007', sidemark: 'Bo Kim, receipt IS-000002' })],
};
const onQuote = (portal, quote) => portal.state.quotes.get(quote).lines.map((l) => [l.sku, l.qty, l.fabric, l.custPO]);

describe('ordering from Best in its dealer cart', () => {
  let browser;
  let portal;
  let page;
  before(async () => {
    browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  });
  beforeEach(async () => {
    await page?.close();
    await portal?.close();
    portal = await startBestStandin();
    page = await browser.newPage();
    await signInToBest(page, { username: 'dealer', password: 'secret' }, portal.base);
  });
  after(async () => {
    await browser?.close();
    await portal?.close();
  });

  it('builds one quote for the PO: each piece in its cover and kind, tagged for its customer, with the salesperson’s note and Best’s price', async () => {
    const seen = [];
    const built = await buildBestQuote(page, ORDER, { onAdded: (added) => seen.push(added.id) }, portal.base);
    assert.equal(built.customer, '12388');
    const quote = portal.state.quotes.get(built.quote);
    assert.equal(quote.desc, 'PO-0007');
    assert.equal(quote.po, 'PO-0007');
    assert.deepEqual(
      quote.lines.map((l) => [l.sku, l.qty, l.fabric, l.tagFor, l.custPO, l.notes, l.productType]),
      [
        ['C10HB', '1', '20222', 'Ann Lee, receipt IS-000001', 'PO-0007-1', 'Nailhead trim', 'CH'],
        ['S45E', '2', '23007', 'Bo Kim, receipt IS-000002', 'PO-0007-2', '', 'CH'],
      ],
    );
    assert.deepEqual(built.added.map((a) => a.best_price_cents), [39400, 89900]);
    assert.deepEqual(seen, ['poln_1', 'poln_2']);
  });

  it('never doubles a line when the same PO is built again: one already marked is replaced', async () => {
    const first = await buildBestQuote(page, ORDER, {}, portal.base);
    const again = await buildBestQuote(page, { ...ORDER, quote: first.quote, lines: [ORDER.lines[1], line(3, { sku: 'C10DW', cover: '22911' })] }, {}, portal.base);
    assert.equal(again.quote, first.quote);
    assert.deepEqual(onQuote(portal, first.quote).map((l) => l[3]).sort(), ['PO-0007-1', 'PO-0007-2', 'PO-0007-3']);
  });

  it('takes a dropped line off, and puts a changed one on again as the PO has it now', async () => {
    const first = await buildBestQuote(page, ORDER, {}, portal.base);
    const removed = [];
    await buildBestQuote(
      page,
      { ...ORDER, quote: first.quote, remove: [{ id: 'poln_2', position: 2 }, { id: 'poln_1', position: 1 }], lines: [{ ...ORDER.lines[0], quantity: 3 }] },
      { onRemoved: (id) => removed.push(id) },
      portal.base,
    );
    assert.deepEqual(removed, ['poln_2', 'poln_1']);
    assert.deepEqual(onQuote(portal, first.quote), [['C10HB', '3', '20222', 'PO-0007-1']]);
  });

  it('finds the quote a build that lost Best’s answer to Add started, by its description, instead of starting a second one', async () => {
    portal.state.drop.add('add');
    const first = await buildBestQuote(page, ORDER, {}, portal.base);
    assert.equal(portal.state.quotes.size, 1);
    // Built again with no quote number saved, as after a build that died: still the one quote, no line twice.
    const again = await buildBestQuote(page, ORDER, {}, portal.base);
    assert.equal(again.quote, first.quote);
    assert.equal(portal.state.quotes.size, 1);
    assert.equal(portal.state.quotes.get(again.quote).lines.length, 2);
  });

  it('picks its own quote on the Add form when the cart holds two, waiting for Best to load the form again', async () => {
    const other = await buildBestQuote(page, { ...ORDER, display: 'PO-0006', lines: [line(1)] }, {}, portal.base);
    const ours = await buildBestQuote(page, ORDER, {}, portal.base);
    assert.notEqual(other.quote, ours.quote);
    assert.equal(portal.state.quotes.get(other.quote).lines.length, 1);
    assert.equal(portal.state.quotes.get(ours.quote).lines.length, 2);
  });

  it('records what Best said against the line it turned down, and goes on with the rest', async () => {
    const rejected = [];
    const built = await buildBestQuote(
      page,
      { ...ORDER, lines: [line(1, { cover: '99999' }), line(2), line(3, { notes: 'x'.repeat(241) })] },
      { onRejected: (r) => rejected.push(r) },
      portal.base,
    );
    assert.deepEqual(built.added.map((a) => a.id), ['poln_2']);
    assert.deepEqual(rejected, [
      { id: 'poln_1', error: 'Best turned down C10HB in cover 99999: Fabric 99999 is invalid for this item.' },
      { id: 'poln_3', error: 'The note for C10HB is 241 characters, and Best’s notes box takes 240. Shorten it on the sale, then update Best’s cart.' },
    ]);
  });

  it('tells line 1 from line 10 by its whole mark', async () => {
    const built = await buildBestQuote(page, { ...ORDER, lines: [line(10)] }, {}, portal.base);
    const again = await buildBestQuote(page, { ...ORDER, quote: built.quote, lines: [line(1)] }, {}, portal.base);
    assert.deepEqual(again.added.map((a) => a.id), ['poln_1']);
    assert.deepEqual(onQuote(portal, built.quote).map((l) => l[3]), ['PO-0007-10', 'PO-0007-1']);
  });

  it('releases the quote to Best’s sales rep, which is the order', async () => {
    const { quote } = await buildBestQuote(page, ORDER, {}, portal.base);
    const released = await releaseBestQuote(page, { quote }, portal.base);
    assert.deepEqual(released, { quote, released_to: 'HOWARD, JAMIE' });
    assert.deepEqual(portal.state.released, [quote]);
  });

  it('after a release whose answer was lost, reads the cart again: Best says it went, so it went', async () => {
    const { quote } = await buildBestQuote(page, ORDER, {}, portal.base);
    portal.state.drop.add('release');
    assert.deepEqual(await releaseBestQuote(page, { quote }, portal.base), { quote, released_to: 'HOWARD, JAMIE' });
    // Asked again later, the cart still says it was released, and nothing is released twice.
    assert.equal((await releaseBestQuote(page, { quote }, portal.base)).quote, quote);
    assert.deepEqual(portal.state.released, [quote]);
  });

  it('is unsure, not wrong, about a quote that’s gone from the cart without a word from Best', async () => {
    const { quote } = await buildBestQuote(page, ORDER, {}, portal.base);
    portal.state.quotes.delete(quote);
    await assert.rejects(releaseBestQuote(page, { quote }, portal.base), (err) => err instanceof ReleaseUnsure && /Check Best’s cart/.test(err.message));
  });

  it('deletes a quote that was never released, and refuses one Best released', async () => {
    const built = await buildBestQuote(page, ORDER, {}, portal.base);
    await deleteBestQuote(page, { quote: built.quote }, portal.base);
    assert.equal(portal.state.quotes.has(built.quote), false);
    assert.equal(portal.state.released.includes(built.quote), false);
    const sent = await buildBestQuote(page, { ...ORDER, display: 'PO-0008' }, {}, portal.base);
    await releaseBestQuote(page, { quote: sent.quote }, portal.base);
    await assert.rejects(deleteBestQuote(page, { quote: sent.quote }, portal.base), /released, so it’s an order at Best now/);
  });

  it('says so when Best turns down the saved login', async () => {
    const other = await browser.newPage();
    await assert.rejects(signInToBest(other, { username: 'dealer', password: 'wrong' }, portal.base), /didn’t accept/);
  });
});

describe('Best cart words', () => {
  it('names the kind of piece from Best’s own catalog category, and guesses nothing else', () => {
    assert.deepEqual(['Chairs', 'Recliners', 'Sofas', 'Sectionals', null].map(bestProductType), ['CH', null, null, null, null]);
  });
  it('marks each line with our PO and its place on it, and matches the mark whole', () => {
    assert.equal(linePo('PO-0007', 1), 'PO-0007-1');
    assert.equal(holdsWhole('SUNNY2024 PO-0007-10', 'PO-0007-1'), false);
    assert.equal(holdsWhole('SUNNY2024\nPO-0007-1', 'PO-0007-1'), true);
  });
  it('shortens the name in a long sidemark, never the receipt number', () => {
    assert.equal(fitSidemark('Fabric Preview3848, receipt IS-000001', 30), 'Fabric Prev, receipt IS-000001');
    assert.equal(fitSidemark('Ann Lee, receipt IS-000001', 30), 'Ann Lee, receipt IS-000001');
    assert.equal(fitSidemark('Ann Lee, receipt IS-000001', 12), 'IS-000001');
  });
});
