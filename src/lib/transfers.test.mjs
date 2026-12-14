import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  afterReceiveTransferAction,
  buildTransferLines,
  TRANSFER_STATUS,
  transferNumber,
  transferStats,
  validateCheckIn,
} from './transfers.ts';

const PAGES = new URL('../pages/admin/receiving/', import.meta.url);

test('transferNumber pads to 4 digits', () => {
  assert.equal(transferNumber(1), 'TR-0001');
  assert.equal(transferNumber(42), 'TR-0042');
  assert.equal(transferNumber(12345), 'TR-12345');
});

test('transferStats counts active, draft, in-transit, and unprinted tag runs', () => {
  const stats = transferStats([
    { id: 't1', status: 'draft', units: 4, shipped: 0, received: 0, label_run_id: null, labels_printed_at: null },
    { id: 't2', status: 'in_transit', units: 3, shipped: 3, received: 1, label_run_id: null, labels_printed_at: null },
    { id: 't3', status: 'received', units: 2, shipped: 2, received: 2, label_run_id: 'lbl_1', labels_printed_at: null },
    { id: 't4', status: 'received', units: 5, shipped: 5, received: 5, label_run_id: 'lbl_2', labels_printed_at: '2026-12-13T12:00:00Z' },
    { id: 't5', status: 'cancelled', units: 1, shipped: 0, received: 0, label_run_id: null, labels_printed_at: null },
  ]);
  assert.equal(stats.active, 2);
  assert.equal(stats.draft, 1);
  assert.equal(stats.draftUnits, 4);
  assert.equal(stats.inTransit, 1);
  assert.equal(stats.inTransitUnits, 2);
  assert.equal(stats.received, 2);
  assert.equal(stats.tagsToPrint, 1);
  assert.equal(stats.all, 5);
});

test('buildTransferLines clamps requested quantities to free warehouse stock and drops zeros', () => {
  const lines = buildTransferLines(
    [
      { variant_id: 'v1', free_to_request: 2 },
      { variant_id: 'v2', free_to_request: 0 },
      { variant_id: 'v3', free_to_request: 5 },
    ],
    { v1: 4, v2: 2, v3: 3 },
  );
  assert.deepEqual(lines, [
    { variant_id: 'v1', quantity: 2 },
    { variant_id: 'v3', quantity: 3 },
  ]);
});

test('validateCheckIn flags over-max counts, tracks missing units, and requires exact piece IDs for damaged furniture', () => {
  const ok = validateCheckIn([
    { id: 'l1', max: 2, good: 1, damaged: 0, unitTracked: true },
    { id: 'l2', max: 3, good: 2, damaged: 1, unitTracked: false },
  ]);
  assert.equal(ok.valid, true);
  assert.equal(ok.totalMissing, 1);
  assert.equal(ok.results[0].missing, 1);

  const over = validateCheckIn([{ id: 'l1', max: 2, good: 2, damaged: 1 }]);
  assert.equal(over.valid, false);
  assert.equal(over.results[0].over, true);

  const missingPieceId = validateCheckIn([{ id: 'l1', max: 2, good: 1, damaged: 1, unitTracked: true, damagedUnitIds: [] }]);
  assert.equal(missingPieceId.valid, false);

  const namedPieceId = validateCheckIn([{ id: 'l1', max: 2, good: 1, damaged: 1, unitTracked: true, damagedUnitIds: ['unit_2'] }]);
  assert.equal(namedPieceId.valid, true);

  const empty = validateCheckIn([{ id: 'l1', max: 2, good: 0, damaged: 0 }]);
  assert.equal(empty.valid, false);
});

test('afterReceiveTransferAction stays on the transfer when tags printed, and opens labels page when unprinted', () => {
  assert.deepEqual(
    afterReceiveTransferAction('xfer_1', { label_run_id: 'lbl_1', labels: 4, printed: true }),
    { kind: 'printed', href: '/admin/receiving/transfers/xfer_1/?printed=4' },
  );
  assert.deepEqual(
    afterReceiveTransferAction('xfer_1', { label_run_id: 'lbl_1', labels: 4, printed: false }),
    { kind: 'labels', href: '/admin/receiving/labels/lbl_1/?transfer=xfer_1' },
  );
  assert.deepEqual(
    afterReceiveTransferAction('xfer_1', { label_run_id: null, labels: 0, printed: false }),
    { kind: 'reload', href: '/admin/receiving/transfers/xfer_1/' },
  );
});

test('transfer pages enforce manager role, avoid hardcoded staff names, and wire safe label back-links', () => {
  for (const status of Object.values(TRANSFER_STATUS)) {
    assert.doesNotMatch(status.label, /\b(Tom|Staci)\b/i);
  }
  for (const file of ['transfers/index.astro', 'transfers/new.astro', 'transfers/[id].astro']) {
    const src = readFileSync(new URL(file, PAGES), 'utf8');
    assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/, `${file} must guard manager role`);
    assert.doesNotMatch(src, /\b(Tom|Staci)\b/, `${file} must use role words instead of staff first names`);
  }
  const labelsPage = readFileSync(new URL('labels/[run].astro', PAGES), 'utf8');
  assert.match(labelsPage, /if \(run && transferId\)/, 'labels page must fetch optional transfer separately from the run');
  assert.match(labelsPage, /\/admin\/receiving\/transfers\/\$\{transfer\.id\}\//, 'labels page must link back to the transfer');
});
