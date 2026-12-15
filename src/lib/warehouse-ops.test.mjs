import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MEDUSA_PATH } from './medusa-admin.ts';
import {
  accuracyPercent,
  buildFreightClaimBody,
  buildVendorReturnBody,
  claimNumber,
  countNumber,
  deadlineWords,
  rtvNumber,
} from './warehouse-ops.ts';

const RECEIVING_PAGES = new URL('../pages/admin/receiving/', import.meta.url);

test('warehouse document numbers pad to 4 digits', () => {
  assert.equal(rtvNumber(7), 'RTV-0007');
  assert.equal(claimNumber(14), 'CLM-0014');
  assert.equal(countNumber(1234), 'CNT-1234');
});

test('accuracyPercent formats basis points cleanly and handles null', () => {
  assert.equal(accuracyPercent(null), 'Not posted yet');
  assert.equal(accuracyPercent(undefined), 'Not posted yet');
  assert.equal(accuracyPercent(9840), '98.4%');
  assert.equal(accuracyPercent(10000), '100.0%');
});

test('deadlineWords formats overdue, due today, due tomorrow, and future dates', () => {
  assert.equal(deadlineWords(null), '');
  assert.equal(deadlineWords(-1), '1 day overdue');
  assert.equal(deadlineWords(-4), '4 days overdue');
  assert.equal(deadlineWords(0), 'Due today');
  assert.equal(deadlineWords(1), 'Due tomorrow');
  assert.equal(deadlineWords(5), '5 days left');
});

test('buildVendorReturnBody trims fields, drops empty lines, and normalizes cents', () => {
  const body = buildVendorReturnBody({
    clientId: 'rtv_1',
    vendorId: 'vnd_1',
    locationId: 'loc_1',
    reason: 'damaged',
    authorization: '  RMA-42  ',
    notes: '   ',
    lines: [
      { variant_id: 'var_1', quantity: 2, state: 'damaged', unit_credit_cents: 1250 },
      { variant_id: '', quantity: 3, state: 'damaged' },
      { variant_id: 'var_2', quantity: 0, state: 'damaged' },
      { variant_id: 'var_3', quantity: 1, state: 'available', unit_credit_cents: null },
    ],
  });
  assert.deepEqual(body, {
    client_id: 'rtv_1',
    vendor_id: 'vnd_1',
    location_id: 'loc_1',
    reason: 'damaged',
    authorization: 'RMA-42',
    notes: null,
    lines: [
      { variant_id: 'var_1', quantity: 2, state: 'damaged', unit_credit_cents: 1250 },
      { variant_id: 'var_3', quantity: 1, state: 'available' },
    ],
  });
});

test('buildFreightClaimBody trims fields, drops zero-qty lines, and preserves valid lines', () => {
  const body = buildFreightClaimBody({
    clientId: 'clm_1',
    receiptId: 'rcpt_1',
    carrier: '  Estes Freight  ',
    carrierReference: 'PRO-99',
    deliveredOn: '2026-12-10',
    notes: 'Crushed corner',
    lines: [
      { receipt_line_id: 'rl_1', quantity: 1, value_cents: 45000 },
      { receipt_line_id: 'rl_2', quantity: 0, value_cents: 1000 },
    ],
  });
  assert.deepEqual(body, {
    client_id: 'clm_1',
    receipt_id: 'rcpt_1',
    carrier: 'Estes Freight',
    carrier_reference: 'PRO-99',
    delivered_on: '2026-12-10',
    notes: 'Crushed corner',
    lines: [{ receipt_line_id: 'rl_1', quantity: 1, value_cents: 45000 }],
  });
});

test('warehouse ops pages enforce manager role, avoid inline handlers, and only call allowed Medusa proxy paths', () => {
  const files = [
    'vendor-returns/index.astro',
    'vendor-returns/[id].astro',
    'claims/index.astro',
    'claims/[id].astro',
    'counts/index.astro',
    'counts/[id].astro',
  ];
  for (const file of files) {
    const src = readFileSync(new URL(file, RECEIVING_PAGES), 'utf8');
    assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/, `${file} must guard manager role`);
    const markup = src
      .replace(/^---[\s\S]*?\n---\s*\n/, '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    assert.doesNotMatch(markup, /<[a-z][^>]*\son[a-z]+\s*=/i, `${file} must not use inline HTML event handlers (blocked by CSP)`);
    for (const match of src.matchAll(/\/api\/admin\/medusa\/([^'"`\s?]+)/g)) {
      const staticPath = match[1].replace(/\$\{[^}]+\}/g, 'sample_id');
      assert.match(staticPath, MEDUSA_PATH, `${file} calls disallowed proxy path ${match[1]}`);
    }
  }
});
