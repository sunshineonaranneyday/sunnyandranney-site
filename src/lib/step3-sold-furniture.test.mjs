import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MEDUSA_PATH, patience } from './medusa-admin.ts';
import {
  eligibleGoneBuildings,
  formatImportToast,
  formatStoreDate,
  formatUsdString,
  openStatSummary,
  pageRange,
  soldFurnitureEmptyState,
  soldFurnitureViewHref,
  staffLabel,
  statusBadge,
} from './sold-furniture.ts';

const ADMIN_PAGES = new URL('../pages/admin/', import.meta.url);

test('openStatSummary and soldFurnitureEmptyState never show a false all-clear without a cutoff date or on filtered searches', () => {
  const noCutoffStat = openStatSummary(0, null);
  assert.equal(noCutoffStat.value, 'Not set');
  assert.equal(noCutoffStat.accent, true);
  assert.match(noCutoffStat.note, /cutoff/i);

  const openStat = openStatSummary(3, '2026-11-15');
  assert.equal(openStat.value, '3');
  assert.equal(openStat.accent, true);

  const unlockedStat = openStatSummary(0, '2026-11-15');
  assert.equal(unlockedStat.value, '0');
  assert.equal(unlockedStat.accent, false);
  assert.match(unlockedStat.note, /unlocked/i);

  const noCutoffEmpty = soldFurnitureEmptyState({ status: 'open', q: '', soldFurnitureSince: null });
  assert.match(noCutoffEmpty.title, /No sales are loaded/i);
  assert.equal(noCutoffEmpty.showClearSearch, false);

  const filteredEmpty = soldFurnitureEmptyState({ status: 'open', q: 'sofa', soldFurnitureSince: '2026-11-15' });
  assert.match(filteredEmpty.title, /match "sofa"/i);
  assert.equal(filteredEmpty.showClearSearch, true);

  const clearedEmpty = soldFurnitureEmptyState({ status: 'open', q: '', soldFurnitureSince: '2026-11-15' });
  assert.match(clearedEmpty.title, /Every sold furniture piece is settled/i);
  assert.equal(clearedEmpty.showClearSearch, false);
});

test('eligibleGoneBuildings hides buildings whose tagging finished before the sale date', () => {
  const cfg = {
    store_tagging_finished_at: '2026-12-13T20:00:00Z',
    warehouse_tagging_finished_at: '2026-12-15T20:00:00Z',
  };
  assert.deepEqual(eligibleGoneBuildings('2026-12-10T15:00:00Z', cfg), ['warehouse', 'store']);
  assert.deepEqual(eligibleGoneBuildings('2026-12-14T15:00:00Z', cfg), ['warehouse']);
  assert.deepEqual(eligibleGoneBuildings('2026-12-16T15:00:00Z', cfg), []);
  assert.deepEqual(
    eligibleGoneBuildings('2026-12-16T15:00:00Z', { store_tagging_finished_at: null, warehouse_tagging_finished_at: null }),
    ['warehouse', 'store'],
  );
});

test('formatStoreDate uses Eastern time so late-evening sales do not roll into tomorrow', () => {
  // 2026-12-15T01:30:00Z is Dec 14 8:30 PM EST in Roswell, GA
  assert.equal(formatStoreDate('2026-12-15T01:30:00Z'), 'Dec 14, 2026');
  assert.equal(formatStoreDate('2026-12-14'), 'Dec 14, 2026');
  assert.equal(formatStoreDate(null), 'Not set');
});

test('statusBadge, staffLabel, viewHref, pageRange, formatUsdString, and formatImportToast behave cleanly', () => {
  assert.equal(statusBadge('open').label, 'Needs settlement');
  assert.equal(statusBadge('scanned_out').label, 'Scanned out');
  assert.equal(statusBadge('pickup_opened').label, 'Pickup opened');
  assert.equal(staffLabel('warehouse@sunnyandranney.com'), 'warehouse');
  assert.equal(staffLabel('Peter'), 'Peter');

  assert.equal(soldFurnitureViewHref({ status: 'open', q: '' }, { status: 'resolved' }), '/admin/receiving/sold-furniture/?status=resolved');
  assert.equal(soldFurnitureViewHref({ status: 'open', q: 'chair' }, { q: '' }), '/admin/receiving/sold-furniture/');

  assert.deepEqual(pageRange(50, 25, 120, 50), {
    start: 51,
    end: 75,
    hasPrev: true,
    hasNext: true,
    prevOffset: 0,
    nextOffset: 100,
  });

  assert.equal(formatUsdString('1295.00'), '$1,295.00');
  assert.equal(formatUsdString('38'), '$38.00');
  assert.equal(formatUsdString(null), '');
  assert.equal(formatUsdString(''), '');

  const okToast = formatImportToast({
    title: 'Aloha Candle',
    price_book: { updated: true },
    order_emails_rematched: { items_matched: 2 },
  });
  assert.equal(okToast.tone, 'ok');
  assert.match(okToast.message, /refreshed register prices.*matched 2 order email lines/i);

  const errToast = formatImportToast({
    title: 'Aloha Candle',
    price_book: { updated: false, error: 'db timeout' },
    order_emails_rematched: { items_matched: 0 },
  });
  assert.equal(errToast.tone, 'error');
  assert.match(errToast.message, /register prices did not refresh yet \(db timeout\)/i);
});

test('medusa-admin patience grants 60s to single-product import and sold-furniture config sync', () => {
  assert.equal(patience('purchasing/shopify-import-product'), 60_000);
  assert.equal(patience('warehouse/sold-furniture/config'), 60_000);
});

test('sold furniture and order emails pages guard manager role, avoid inline handlers, support camera scan, and only call allowed Medusa proxy paths', () => {
  for (const file of ['receiving/sold-furniture/index.astro', 'buying/order-emails/index.astro']) {
    const src = readFileSync(new URL(file, ADMIN_PAGES), 'utf8');
    assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/, `${file} must guard manager role`);
    const markup = src
      .replace(/^---[\s\S]*?\n---\s*\n/, '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    assert.doesNotMatch(markup, /<[a-z][^>]*\son[a-z]+\s*=/i, `${file} must not use inline HTML event handlers`);
    for (const match of src.matchAll(/\/api\/admin\/medusa\/([^'"`\s?]+)/g)) {
      const staticPath = match[1].replace(/\$\{[^}]+\}/g, 'sample_id');
      assert.match(staticPath, MEDUSA_PATH, `${file} calls disallowed proxy path ${match[1]}`);
    }
  }

  const receivingSrc = readFileSync(new URL('receiving/index.astro', ADMIN_PAGES), 'utf8');
  const subnavSrc = readFileSync(new URL('../components/admin/SectionSubnav.astro', import.meta.url), 'utf8');
  assert.match(receivingSrc, /SectionSubnav\s+section="receiving"/);
  assert.match(subnavSrc, /href:\s*'\/admin\/receiving\/sold-furniture\/'/);

  const soldSrc = readFileSync(new URL('receiving/sold-furniture/index.astro', ADMIN_PAGES), 'utf8');
  assert.match(soldSrc, /BarcodeDetector/);
  assert.match(soldSrc, /data-camera-for="scan-tag-code"/);

  const orderEmailsSrc = readFileSync(new URL('buying/order-emails/index.astro', ADMIN_PAGES), 'utf8');
  assert.match(orderEmailsSrc, /purchasing\/shopify-search/);
  assert.match(orderEmailsSrc, /purchasing\/shopify-import-product/);
  assert.match(orderEmailsSrc, /AbortController/);
});
