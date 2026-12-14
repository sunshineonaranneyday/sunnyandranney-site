import assert from 'node:assert/strict';
import test from 'node:test';
import {
  emailHasDateChange,
  emailMissingCatalogCount,
  emailNeedsPo,
  orderEmailAttentionCount,
  orderEmailStats,
} from './order-emails.ts';
import { parseRawEmail, stripHtml } from '../../workers/order-emails/src/parse-raw.ts';

test('parseRawEmail extracts headers, plain text, and HTML fallback from multipart MIME emails', () => {
  const raw = [
    'From: "Faire Wholesale" <orders@faire.com>',
    'Subject: =?UTF-8?Q?Your_Faire_order_from_Four_Hands_#B1234567?=',
    'Message-ID: <faire-msg-01@faire.com>',
    'Date: Mon, 14 Dec 2026 14:30:00 +0000',
    'Content-Type: multipart/alternative; boundary="b123"',
    '',
    '--b123',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Order #B1234567 confirmed.=0AEstimated delivery: Dec 22, 2026',
    '--b123',
    'Content-Type: text/html; charset="utf-8"',
    '',
    '<p>Order #B1234567</p>',
    '--b123--',
  ].join('\r\n');

  const parsed = parseRawEmail(raw, 'bounce@faire.com');
  assert.equal(parsed.message_id, 'faire-msg-01@faire.com');
  assert.equal(parsed.from_email, 'orders@faire.com');
  assert.equal(parsed.from_name, 'Faire Wholesale');
  assert.equal(parsed.subject, 'Your Faire order from Four Hands #B1234567');
  assert.match(parsed.text_body, /Order #B1234567 confirmed\./);
  assert.match(parsed.text_body, /Estimated delivery: Dec 22, 2026/);
});

test('stripHtml converts table and paragraph HTML cleanly into text lines', () => {
  const html = '<html><body><style>.a{color:red}</style><p>PO-0042</p><table><tr><td>SKU: JF-2190</td><td>Qty 2</td></tr></table></body></html>';
  const text = stripHtml(html);
  assert.doesNotMatch(text, /color:red/);
  assert.match(text, /PO-0042/);
  assert.match(text, /SKU: JF-2190/);
});

test('orderEmailStats and helpers count needs_review, missing POs, date updates, and uncataloged items', () => {
  const base = {
    message_id: 'm1',
    from_email: 'orders@faire.com',
    from_name: 'Faire',
    subject: 'Order confirmed',
    received_at: '2026-12-14T14:00:00Z',
    kind: 'order_confirmation',
    vendor_id: 'v1',
    vendor_name: 'Jofran',
    parsed_po_numbers: [],
    confirmation_number: 'SO-1',
    expected_on: '2026-12-22',
    expected_raw: 'Dec 22, 2026',
    carrier: null,
    tracking_number: null,
    items: [],
    applied_at: null,
    applied_by: null,
    reviewed_at: null,
    reviewed_by: null,
    notes: null,
    candidate_pos: [],
  };
  const missingPo = {
    ...base,
    id: 'e1',
    status: 'needs_review',
    purchase_order_id: null,
    matched_po: null,
    items: [{ sku: 'NEW-99', title: 'New Accent Chair', quantity: 2, unit_cost_cents: 25000, variant_id: null, in_catalog: false }],
  };
  const dateUpdate = {
    ...base,
    id: 'e2',
    status: 'needs_review',
    purchase_order_id: 'po_1',
    matched_po: { id: 'po_1', display_number: 'PO-0042', status: 'ordered', expected_on: '2026-12-18', vendor_confirmation: null, vendor_name: 'Jofran' },
  };
  const matched = {
    ...base,
    id: 'e3',
    status: 'matched',
    purchase_order_id: 'po_2',
    matched_po: { id: 'po_2', display_number: 'PO-0041', status: 'ordered', expected_on: '2026-12-22', vendor_confirmation: 'SO-1', vendor_name: 'Jofran' },
  };

  assert.equal(emailNeedsPo(missingPo), true);
  assert.equal(emailNeedsPo(dateUpdate), false);
  assert.equal(emailHasDateChange(dateUpdate), true);
  assert.equal(emailHasDateChange(matched), false);
  assert.equal(emailMissingCatalogCount(missingPo), 1);

  const stats = orderEmailStats([missingPo, dateUpdate, matched]);
  assert.deepEqual(stats, {
    total: 3,
    needs_review: 2,
    missing_po: 1,
    date_updates: 1,
    missing_items: 1,
    matched: 1,
    ignored: 0,
  });
  assert.equal(orderEmailAttentionCount(stats), 1);
  assert.equal(orderEmailAttentionCount({ ...stats, needs_review: 0 }), 0);
});
