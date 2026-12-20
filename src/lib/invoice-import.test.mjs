import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invoiceImportStatus,
  splitRecordedInvoices,
  validateInvoiceImportResponse,
} from './invoice-import.ts';

function sample(overrides = {}) {
  return {
    parsed: {
      source: 'faire',
      invoice_number: 'INV-100',
      invoice_date: '2026-12-16',
      due_date: '2027-01-15',
      po_numbers: [42],
      vendor_hint: 'Faire',
      freight_cents: 1500,
      tax_cents: 0,
      discount_cents: 0,
      total_cents: 11500,
    },
    purchase_orders: [{ id: 'po_1', number: 42, vendor_name: 'Faire' }],
    lines: [
      {
        sku: 'SKU-1',
        description: 'Candle',
        quantity: 2,
        unit_cost_cents: 5000,
        line_total_cents: 10000,
        purchase_order_id: 'po_1',
        purchase_order_number: 42,
        po_unit_cost_cents: 5000,
        match_status: 'matched',
      },
    ],
    summary: { total_lines: 1, matched_lines: 1, cost_differs_lines: 0, unmatched_lines: 0 },
    ...overrides,
  };
}

test('validateInvoiceImportResponse rejects missing or malformed payloads and accepts valid ones', () => {
  assert.equal(validateInvoiceImportResponse(null), null);
  assert.equal(validateInvoiceImportResponse({}), null);
  assert.equal(validateInvoiceImportResponse({ parsed: { source: 'unknown' }, summary: {}, lines: [], purchase_orders: [] }), null);
  assert.equal(validateInvoiceImportResponse({ parsed: { source: 'pdf' }, summary: { total_lines: 1 }, lines: [], purchase_orders: [] }), null);
  const ok = sample();
  assert.equal(validateInvoiceImportResponse(ok), ok);
});

test('invoiceImportStatus reports exact blocker reason in order and blocks stale previews', () => {
  const zeroLines = sample({
    lines: [],
    summary: { total_lines: 0, matched_lines: 0, cost_differs_lines: 0, unmatched_lines: 0 },
  });
  assert.deepEqual(invoiceImportStatus(zeroLines), {
    canCommit: false,
    title: '2. Matched preview',
    badgeText: 'No invoice lines found',
    badgeClass: 'badge badge-warn',
  });

  const noNumber = sample({ parsed: { ...sample().parsed, invoice_number: null } });
  assert.equal(invoiceImportStatus(noNumber).canCommit, false);
  assert.equal(invoiceImportStatus(noNumber).badgeText, 'No invoice # found');

  const noPo = sample({ purchase_orders: [] });
  assert.equal(invoiceImportStatus(noPo).canCommit, false);
  assert.equal(invoiceImportStatus(noPo).badgeText, 'No PO matched');

  const unmatched = sample({
    summary: { total_lines: 2, matched_lines: 1, cost_differs_lines: 0, unmatched_lines: 1 },
  });
  assert.equal(invoiceImportStatus(unmatched).canCommit, false);
  assert.equal(invoiceImportStatus(unmatched).badgeText, '1 unmatched');

  const costDiffersOnly = sample({
    summary: { total_lines: 1, matched_lines: 0, cost_differs_lines: 1, unmatched_lines: 0 },
  });
  assert.equal(invoiceImportStatus(costDiffersOnly).canCommit, true);
  assert.equal(invoiceImportStatus(costDiffersOnly).badgeText, 'Ready to record');

  const stale = invoiceImportStatus(sample(), { stale: true });
  assert.equal(stale.canCommit, false);
  assert.equal(stale.badgeText, 'Changed since preview. Preview again.');
});

test('invoiceImportStatus and splitRecordedInvoices distinguish newly created vs already recorded invoices', () => {
  const already = sample({
    recorded_invoices: [
      { purchase_order_id: 'po_1', created: false, invoice: { number: 'INV-100', total_cents: 11500 }, cases: [] },
    ],
  });
  assert.equal(splitRecordedInvoices(already.recorded_invoices).created.length, 0);
  assert.equal(splitRecordedInvoices(already.recorded_invoices).alreadyRecorded.length, 1);
  assert.deepEqual(invoiceImportStatus(already, { committed: true }), {
    canCommit: false,
    title: 'Vendor invoice already recorded',
    badgeText: 'Already recorded',
    badgeClass: 'badge badge-approved',
  });

  const mixed = sample({
    recorded_invoices: [
      { purchase_order_id: 'po_1', created: true, invoice: { number: 'INV-100-PO42', total_cents: 5000 }, cases: [] },
      { purchase_order_id: 'po_2', created: false, invoice: { number: 'INV-100-PO43', total_cents: 6500 }, cases: [] },
    ],
  });
  assert.equal(invoiceImportStatus(mixed, { committed: true }).badgeText, '1 new · 1 existing');
});
