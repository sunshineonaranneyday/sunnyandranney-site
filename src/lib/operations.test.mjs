import assert from 'node:assert/strict';
import test from 'node:test';
import { BOOKS_PAGES } from './books.ts';
import { caseTypeLabel, otbUsedPercent } from './operations.ts';

test('caseTypeLabel maps known ledger cases and formats unknown ones', () => {
  assert.equal(caseTypeLabel('drawer_variance'), 'Cash drawer variance');
  assert.equal(caseTypeLabel('tender_mismatch'), 'Tender or bounced check');
  assert.equal(caseTypeLabel('some_future_case'), 'some future case');
});

test('otbUsedPercent caps at 100 and handles zero budget', () => {
  assert.equal(otbUsedPercent(0, 0, 0), 0);
  assert.equal(otbUsedPercent(0, 5000, 0), 100);
  assert.equal(otbUsedPercent(100_000, 40_000, 20_000), 60);
  assert.equal(otbUsedPercent(100_000, 80_000, 50_000), 100);
});

test('BOOKS_PAGES includes Cases & stuck sales tab', () => {
  assert.ok(BOOKS_PAGES.some((p) => p.href === '/admin/sales-tax/books/cases/'));
});
