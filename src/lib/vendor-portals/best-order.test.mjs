import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright';
import { bestProductType, buildBestQuote, deleteBestQuote, linePo, releaseBestQuote, signInToBest } from './best-order.mjs';
import { startBestStandin } from './best-portal-standin.mjs';

const ORDER = {
  quote: null,
  display: 'PO-0007',
  lines: [
    { id: 'poln_1', position: 1, sku: 'C10HB', quantity: 1, cover: '20222', sidemark: 'Ann Lee, receipt IS-000001', notes: 'Nailhead trim' },
    { id: 'poln_2', position: 2, sku: 'S45E', quantity: 2, cover: '23007', sidemark: 'Bo Kim, receipt IS-000002' },
  ],
};

describe('ordering from Best in its dealer cart', () => {
  let browser;
  let portal;
  let page;
  before(async () => {
    browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
    portal = await startBestStandin();
    page = await browser.newPage();
    await signInToBest(page, { username: 'dealer', password: 'secret' }, portal.base);
  });
  after(async () => {
    await browser?.close();
    await portal?.close();
  });

  it('builds one quote for the PO: each piece in its cover, tagged for its customer, with the salesperson’s note and Best’s price', async () => {
    const seen = [];
    const built = await buildBestQuote(page, ORDER, { onAdded: (added) => seen.push(added.id) }, portal.base);
    assert.equal(built.customer, '12388');
    const quote = portal.state.quotes.get(built.quote);
    assert.equal(quote.desc, 'PO-0007');
    assert.equal(quote.po, 'PO-0007');
    assert.deepEqual(
      quote.lines.map((l) => [l.sku, l.qty, l.fabric, l.tagFor, l.custPO, l.notes]),
      [
        ['C10HB', '1', '20222', 'Ann Lee, receipt IS-000001', 'PO-0007-1', 'Nailhead trim'],
        ['S45E', '2', '23007', 'Bo Kim, receipt IS-000002', 'PO-0007-2', ''],
      ],
    );
    assert.deepEqual(built.added.map((a) => a.best_price_cents), [39400, 89900]);
    assert.deepEqual(seen, ['poln_1', 'poln_2']);
  });

  it('never doubles a line when the same PO is built again, and adds only what’s new', async () => {
    const [quote] = portal.state.quotes.keys();
    const more = { ...ORDER, quote, lines: [...ORDER.lines, { id: 'poln_3', position: 3, sku: 'C10DW', quantity: 1, cover: '22911', sidemark: 'Cy Ng, receipt IS-000003' }] };
    const built = await buildBestQuote(page, more, {}, portal.base);
    assert.equal(built.quote, quote);
    assert.deepEqual(built.added.map((a) => Boolean(a.already)), [true, true, false]);
    assert.equal(portal.state.quotes.get(quote).lines.length, 3);
  });

  it('stops with what Best said when it turns down a cover', async () => {
    const [quote] = portal.state.quotes.keys();
    const bad = { ...ORDER, quote, lines: [{ id: 'poln_9', position: 8, sku: 'C10HB', quantity: 1, cover: '99999', sidemark: 'X' }] };
    await assert.rejects(buildBestQuote(page, bad, {}, portal.base), /Fabric 99999 is invalid/);
  });

  it('releases the quote to Best’s sales rep, which is the order', async () => {
    const [quote] = portal.state.quotes.keys();
    const released = await releaseBestQuote(page, { quote }, portal.base);
    assert.deepEqual(released, { quote, released_to: 'HOWARD, JAMIE' });
    assert.deepEqual(portal.state.released, [quote]);
    await assert.rejects(releaseBestQuote(page, { quote }, portal.base), /isn’t in Best’s cart/);
  });

  it('deletes a quote that was never released', async () => {
    const built = await buildBestQuote(page, { ...ORDER, display: 'PO-0008' }, {}, portal.base);
    await deleteBestQuote(page, { quote: built.quote }, portal.base);
    assert.equal(portal.state.quotes.has(built.quote), false);
    assert.equal(portal.state.released.includes(built.quote), false);
  });

  it('says so when Best turns down the saved login', async () => {
    const other = await browser.newPage();
    await assert.rejects(signInToBest(other, { username: 'dealer', password: 'wrong' }, portal.base), /didn’t accept/);
  });
});

describe('Best cart words', () => {
  it('names the kind of piece from the item number', () => {
    assert.deepEqual(['C10HB', 'S45E', 'R12', 'G3', 'F10HB'].map(bestProductType), ['CH', 'ST', 'RC', 'CL', 'ST']);
  });
  it('marks each line with our PO and its place on it', () => {
    assert.equal(linePo('PO-0007', 1), 'PO-0007-1');
  });
});
