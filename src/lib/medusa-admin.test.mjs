import assert from 'node:assert/strict';
import test from 'node:test';
import { MEDUSA_PATH, OWNER_MEDUSA_PATH, PORTAL_MEDUSA_PATH, PRICE_LIST_MEDUSA_PATH, STORE_HOURS_MEDUSA_PATH, patience } from './medusa-admin.ts';

test('the admin reaches only the parts of Medusa it works with, the printers and their setup files included', () => {
  for (const path of ['printers', 'printers/', 'printers/warehouse/setup', 'labels/runs/lrun_01ABC/print/', 'labels/runs/lrun_01ABC/zpl', 'purchasing/orders', 'purchasing/open-to-buy', 'purchasing/invoices/import', 'warehouse/pieces/unbox', 'reports/sales', 'reports/tie-out', 'reports/journal-files/2026-12-14/', 'operations/cases', 'operations/customers', 'operations/failed-refunds/lcase_1/payback', 'catalog/meta', 'catalog/products', 'catalog/products/prod_1/archive']) {
    assert.match(path, MEDUSA_PATH);
  }
  for (const path of ['giving/zeffy', 'users', 'api-keys', 'printers/../users', 'printers/%2e%2e/users', 'printersx', '/printers', 'printers//setup', '']) {
    assert.doesNotMatch(path, MEDUSA_PATH, path);
  }
});

test('where the register’s gifts go is the owner’s own route, and nothing else is', () => {
  assert.match('giving/zeffy', OWNER_MEDUSA_PATH);
  for (const path of ['giving', 'giving/zeffy/more', 'giving/../users', 'printers']) assert.doesNotMatch(path, OWNER_MEDUSA_PATH, path);
});

test('a vendor portal’s lists go to their own Medusa route, which the general proxy never reaches', () => {
  assert.match('vendor-catalogs/BHF/portal-lists', PORTAL_MEDUSA_PATH);
  assert.doesNotMatch('vendor-catalogs/BHF/portal-lists', MEDUSA_PATH);
  for (const path of ['vendor-catalogs', 'vendor-catalogs/BHF', 'vendor-catalogs/../users/portal-lists', 'vendor-catalogs/bhf/portal-lists', 'vendor-catalogs/BHF/portal-lists/x']) {
    assert.doesNotMatch(path, PORTAL_MEDUSA_PATH, path);
  }
});

test('a vendor’s price list goes to its own Medusa route, which the general proxy never reaches', () => {
  for (const path of ['vendor-catalogs/BHF/price-list', 'vendor-catalogs/BHF/price-list/', 'vendor-catalogs/ELMT/price-list/undo']) {
    assert.match(path, PRICE_LIST_MEDUSA_PATH, path);
    assert.doesNotMatch(path, MEDUSA_PATH, path);
  }
  for (const path of ['vendor-catalogs/BHF', 'vendor-catalogs/bhf/price-list', 'vendor-catalogs/../users/price-list', 'vendor-catalogs/BHF/price-list/x', 'vendor-catalogs/BHF/price-list/undo/x', 'vendor-catalogs/BHF/portal-lists']) {
    assert.doesNotMatch(path, PRICE_LIST_MEDUSA_PATH, path);
  }
});

test('store hours and Google Business Profile routes stay off the general proxy and get 30s timeout', () => {
  for (const path of [
    'store-hours',
    'store-hours/',
    'store-hours/sync-google',
    'store-hours/apple-synced',
    'store-hours/google/start',
    'store-hours/google/location',
    'store-hours/google/disconnect',
  ]) {
    assert.match(path, STORE_HOURS_MEDUSA_PATH, path);
    assert.doesNotMatch(path, MEDUSA_PATH, path);
    assert.equal(patience(path), 30_000, path);
  }
  for (const path of [
    'store-hours/other',
    'store-hours/google',
    'store-hours/google/other',
    'store-hours/../users',
  ]) {
    assert.doesNotMatch(path, STORE_HOURS_MEDUSA_PATH, path);
  }
});

test('emailing an order outlasts the 15 seconds Medusa gives the mail service', () => {
  for (const path of ['purchasing/orders/po_01ABC/email', 'purchasing/orders/po_01ABC/email/']) assert.equal(patience(path), 30_000);
  for (const path of ['purchasing/orders/po_01ABC', 'purchasing/orders/po_01ABC/email/preview/']) assert.equal(patience(path), 15_000);
  for (const path of ['purchasing/store-buys', 'purchasing/store-buys/']) assert.equal(patience(path), 60_000);
  for (const path of ['catalog/products', 'catalog/products/', 'catalog/products/prod_01ABC/', 'purchasing/invoices/import', 'purchasing/invoices/import/', 'vendor-catalogs/BHF/price-list', 'vendor-catalogs/BHF/price-list/']) assert.equal(patience(path), 45_000);
  // Check now waits on Shopify's reports; the page's own read of the same path stays quick.
  for (const path of ['reports/tie-out', 'reports/tie-out/']) {
    assert.equal(patience(path, 'POST'), 45_000);
    assert.equal(patience(path, 'GET'), 15_000);
    assert.equal(patience(path), 15_000);
  }
});
