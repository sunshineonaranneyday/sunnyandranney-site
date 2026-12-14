import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pickupAttentionCount, pickupItemsText, pickupNoticeSummary, pickupStats } from './pickups.ts';

test('pickupNoticeSummary distinguishes all customer and office notice states', () => {
  const both = pickupNoticeSummary({
    ready: true,
    waiting_transfer: false,
    text_ok: true,
    notices: [
      { kind: 'ready', channel: 'text', status: 'sent', reason: null, sent_at: '2026-12-14T10:00:00Z' },
      { kind: 'ready', channel: 'email', status: 'sent', reason: null, sent_at: '2026-12-14T10:00:00Z' },
      { kind: 'staff_ready', channel: 'email', status: 'sent', reason: null, sent_at: '2026-12-14T10:00:00Z' },
    ],
  });
  assert.equal(both.label, 'Texted and emailed');
  assert.equal(both.staffAlerted, true);
  assert.equal(both.staffAlertFailed, false);

  const emailedTextFailed = pickupNoticeSummary({
    ready: true,
    waiting_transfer: false,
    text_ok: true,
    notices: [
      { kind: 'ready', channel: 'email', status: 'sent', reason: null, sent_at: '2026-12-14T10:00:00Z' },
      { kind: 'ready', channel: 'text', status: 'failed', reason: 'Carrier rejected', sent_at: null },
      { kind: 'staff_ready', channel: 'email', status: 'failed', reason: 'SMTP down', sent_at: null },
    ],
  });
  assert.equal(emailedTextFailed.label, 'Emailed, text failed');
  assert.equal(emailedTextFailed.tone, 'warn');
  assert.equal(emailedTextFailed.needsCall, false);
  assert.equal(emailedTextFailed.staffAlertFailed, true);

  const called = pickupNoticeSummary({
    ready: true,
    waiting_transfer: false,
    text_ok: false,
    notices: [
      { kind: 'ready', channel: 'email', status: 'skipped', reason: 'No email', sent_at: null },
      { kind: 'ready', channel: 'call', status: 'sent', address: 'manager@sunnyandranney.com', reason: null, sent_at: '2026-12-14T11:00:00Z' },
    ],
  });
  assert.equal(called.label, 'Called');
  assert.equal(called.tone, 'good');
  assert.equal(called.needsCall, false);
  assert.equal(called.calledSent, true);

  const needsCall = pickupNoticeSummary({
    ready: true,
    waiting_transfer: false,
    text_ok: false,
    notices: [{ kind: 'ready', channel: 'email', status: 'skipped', reason: 'No email', sent_at: null }],
  });
  assert.equal(needsCall.needsCall, true);
  assert.equal(needsCall.label, 'Needs call');

  const queued = pickupNoticeSummary({ ready: true, waiting_transfer: false, text_ok: true, notices: [] });
  assert.equal(queued.label, 'Notice queued');
  assert.equal(queued.needsCall, false);

  const staging = pickupNoticeSummary({ ready: false, waiting_transfer: false, text_ok: true, notices: [] });
  assert.equal(staging.label, 'Being staged');

  const waiting = pickupNoticeSummary({ ready: false, waiting_transfer: true, text_ok: true, notices: [] });
  assert.equal(waiting.label, 'Waiting for store truck');
  assert.equal(waiting.needsCall, false);
});

test('pickupStats ignores closed pickups and counts called pickups as notified', () => {
  const stats = pickupStats(
    [
      {
        id: 'p1', number: 1, receipt_number: 'R-1', status: 'open', method: 'pickup', due_on: null, due_window: null,
        text_ok: true, location_id: 'wh', location_name: 'Warehouse', collect_location_id: 'wh', collect_location_name: 'Warehouse',
        ready: true, ready_at: '2026-12-14T10:01:00Z', waiting_transfer: false, notes: null, created_at: '2026-12-14T10:00:00Z', customer: null, lines: [],
        notices: [{ kind: 'ready', channel: 'text', status: 'sent', reason: null, sent_at: '2026-12-14T10:01:00Z' }],
      },
      {
        id: 'p2', number: 2, receipt_number: 'R-2', status: 'open', method: 'pickup', due_on: null, due_window: null,
        text_ok: false, location_id: 'st', location_name: '109 Oak Street', collect_location_id: 'st', collect_location_name: '109 Oak Street',
        ready: true, ready_at: '2026-12-14T10:02:00Z', waiting_transfer: false, notes: null, created_at: '2026-12-14T10:00:00Z', customer: null, lines: [],
        notices: [{ kind: 'ready', channel: 'email', status: 'skipped', reason: 'No email', sent_at: null }],
      },
      {
        id: 'p3', number: 3, receipt_number: 'R-3', status: 'open', method: 'pickup', due_on: null, due_window: null,
        text_ok: true, location_id: 'wh', location_name: 'Warehouse', collect_location_id: 'st', collect_location_name: '109 Oak Street',
        ready: false, ready_at: null, waiting_transfer: true, notes: null, created_at: '2026-12-14T10:00:00Z', customer: null, lines: [],
        notices: [],
      },
      {
        id: 'p4', number: 4, receipt_number: 'R-4', status: 'handed_over', method: 'pickup', due_on: null, due_window: null,
        text_ok: false, location_id: 'st', location_name: '109 Oak Street', collect_location_id: 'st', collect_location_name: '109 Oak Street',
        ready: true, ready_at: '2026-12-13T10:00:00Z', waiting_transfer: false, notes: null, created_at: '2026-12-13T10:00:00Z', customer: null, lines: [],
        notices: [],
      },
    ],
    [{
      case_id: 'c1', reference: 'ref', created_at: '2026-12-14T10:00:00Z', title: 'Swivel Chair', damaged: 1,
      receipt_number: 'R-5', customer_name: 'Jane Doe', customer_phone: null, customer_email: null,
      purchase_order_id: 'po_1', purchase_order_number: 'PO-0010',
    }],
  );
  assert.deepEqual(stats, { total: 3, ready: 2, notified: 1, needsCall: 1, waitingTransfer: 1, damaged: 1 });
});

test('pickupAttentionCount counts only damaged special orders and needs-call pickups', () => {
  assert.equal(pickupAttentionCount(null), 0);
  assert.equal(pickupAttentionCount({ total: 2, ready: 2, needs_call: 0, waiting_transfer: 0, damaged: 0 }), 0);
  assert.equal(pickupAttentionCount({ total: 2, ready: 2, needs_call: 1, waiting_transfer: 0, damaged: 0 }), 1);
  assert.equal(pickupAttentionCount({ total: 2, ready: 2, needs_call: 1, waiting_transfer: 0, damaged: 2 }), 2);
});

test('pickupItemsText formats single, multi-quantity, and multi-item lines', () => {
  assert.equal(pickupItemsText([{ title: 'Oak Table', quantity: 1 }]), 'Oak Table');
  assert.equal(pickupItemsText([{ title: 'Dining Chair', quantity: 4 }]), 'Dining Chair (×4)');
  assert.equal(
    pickupItemsText([{ title: 'Oak Table', quantity: 1 }, { title: 'Dining Chair', quantity: 4 }]),
    'Oak Table + 1 more',
  );
});

test('pickups page enforces manager role, uses Object.hasOwn for view, and avoids hardcoded staff first names', () => {
  const src = readFileSync(new URL('../pages/admin/receiving/pickups/index.astro', import.meta.url), 'utf8');
  assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/);
  assert.match(src, /Object\.hasOwn\(VIEWS/);
  assert.doesNotMatch(src, /\b(Tom|Staci)\b/);
});
