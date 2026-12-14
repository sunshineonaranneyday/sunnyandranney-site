import assert from 'node:assert/strict';
import test from 'node:test';
import {
  emailBadgeInfo,
  emailCanMakePo,
  emailMadePo,
  emailHasDateChange,
  emailMissingCatalogCount,
  emailNeedsPo,
  emailPoMismatchCount,
  orderEmailAttentionCount,
  orderEmailStats,
} from './order-emails.ts';
import { parseRawEmail, stripHtml } from '../../workers/order-emails/src/parse-raw.ts';
import { handleOrderEmail } from '../../workers/order-emails/src/index.ts';

function fakeMessage(rawText, from = 'orders@faire.com', to = 'orders@sunnyandranney.com') {
  const forwarded = [];
  const rejected = [];
  const raw = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(rawText));
      controller.close();
    },
  });
  return {
    forwarded,
    rejected,
    message: {
      from,
      to,
      raw,
      async forward(rcpt) {
        forwarded.push(rcpt);
      },
      setReject(reason) {
        rejected.push(reason);
      },
    },
  };
}

test('parseRawEmail extracts headers, plain text, and HTML fallback from multipart MIME emails', () => {
  const raw = [
    'From: "Faire Wholesale" <orders@faire.com>',
    'To: "Buying Desk" <buying@sunnyandranney.com>',
    'Cc: orders@sunnyandranney.com',
    'Reply-To: support@faire.com',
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
  assert.deepEqual(parsed.to_emails, ['buying@sunnyandranney.com']);
  assert.deepEqual(parsed.cc_emails, ['orders@sunnyandranney.com']);
  assert.equal(parsed.reply_to, 'support@faire.com');
  assert.equal(parsed.subject, 'Your Faire order from Four Hands #B1234567');
  assert.match(parsed.text_body, /Order #B1234567 confirmed\./);
  assert.match(parsed.text_body, /Estimated delivery: Dec 22, 2026/);
});

test('parseRawEmail unwraps Gmail and Outlook forwarded vendor emails', () => {
  const gmailFwd = [
    'From: buyer@sunnyandranney.com',
    'To: orders@sunnyandranney.com',
    'Subject: Fwd: Order Confirmation #SO-8812',
    'Date: Mon, 14 Dec 2026 15:00:00 +0000',
    '',
    'Passing this along.',
    '',
    '---------- Forwarded message ---------',
    'From: Jofran Orders <orders@jofran.com>',
    'Date: Mon, 14 Dec 2026 12:15:00 +0000',
    'Subject: Order Confirmation #SO-8812',
    'To: buyer@sunnyandranney.com',
    '',
    'Estimated delivery: Dec 22, 2026',
    'SKU: JF-2190 Qty: 2',
  ].join('\r\n');

  const p1 = parseRawEmail(gmailFwd);
  assert.equal(p1.from_email, 'orders@jofran.com');
  assert.equal(p1.from_name, 'Jofran Orders');
  assert.equal(p1.subject, 'Order Confirmation #SO-8812');
  assert.equal(p1.received_at, '2026-12-14T12:15:00.000Z');
  assert.match(p1.text_body, /SKU: JF-2190/);

  const outlookFwd = [
    'From: buyer@sunnyandranney.com',
    'To: orders@sunnyandranney.com',
    'Subject: FW: Shipment Confirmation for PO-0042',
    'Date: Mon, 14 Dec 2026 16:00:00 +0000',
    '',
    'From: Shipping Desk <shipping@fourhands.com>',
    'Sent: Monday, December 14, 2026 1:00 PM',
    'To: buyer@sunnyandranney.com',
    'Subject: Shipment Confirmation for PO-0042',
    '',
    'Expected delivery: Dec 23, 2026',
  ].join('\r\n');

  const p2 = parseRawEmail(outlookFwd);
  assert.equal(p2.from_email, 'shipping@fourhands.com');
  assert.equal(p2.subject, 'Shipment Confirmation for PO-0042');
  assert.match(p2.text_body, /Expected delivery: Dec 23, 2026/);
});

test('parseRawEmail preserves vendor To/Cc on outgoing CCed order emails', () => {
  const outgoing = [
    'From: buyer@sunnyandranney.com',
    'To: orders@jofran.com, sales@jofran.com',
    'Cc: orders@sunnyandranney.com',
    'Subject: PO-0042 Order Request',
    'Date: Mon, 14 Dec 2026 14:00:00 +0000',
    '',
    'Please place PO-0042 for 2x JF-2190.',
  ].join('\r\n');

  const parsed = parseRawEmail(outgoing);
  assert.equal(parsed.from_email, 'buyer@sunnyandranney.com');
  assert.deepEqual(parsed.to_emails, ['orders@jofran.com', 'sales@jofran.com']);
  assert.deepEqual(parsed.cc_emails, ['orders@sunnyandranney.com']);
});

test('parseRawEmail handles windows-1252 charset, base64, HTML-only, nested multipart with PDF, missing Date, and folded headers', () => {
  // 1. windows-1252 quoted-printable (=97 em dash, =E9 é) + folded Subject + missing Date
  const win1252 = [
    'From: orders@vendor.example',
    'Subject: Order Confirmation',
    ' for Caf=?ISO-8859-1?Q?=E9?= Table',
    'Content-Type: text/plain; charset="windows-1252"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Caf=E9 Table =97 Expected delivery: Dec 24, 2026',
  ].join('\r\n');
  const p1 = parseRawEmail(win1252);
  assert.equal(p1.subject, 'Order Confirmation for Café Table');
  assert.match(p1.text_body, /Café Table — Expected delivery/);
  assert.ok(!Number.isNaN(Date.parse(p1.received_at)));

  // 2. Base64 HTML-only email
  const htmlB64 = Buffer.from('<p>Order #9910</p><p>SKU: FH-9001 Qty: 2</p>', 'utf8').toString('base64');
  const b64Html = [
    'From: orders@fourhands.com',
    'Subject: Order #9910',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    htmlB64,
  ].join('\r\n');
  const p2 = parseRawEmail(b64Html);
  assert.match(p2.text_body, /Order #9910/);
  assert.match(p2.text_body, /SKU: FH-9001 Qty: 2/);

  // 3. Nested multipart/alternative inside multipart/mixed with PDF attachment
  const nested = [
    'From: billing@jofran.com',
    'Subject: Invoice + Packing Slip for PO-0042',
    'Content-Type: multipart/mixed; boundary="outer"',
    '',
    '--outer',
    'Content-Type: multipart/alternative; boundary="inner"',
    '',
    '--inner',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Attached is your packing slip for PO-0042. Expected delivery: Dec 28, 2026',
    '--inner',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Attached is your packing slip.</p>',
    '--inner--',
    '--outer',
    'Content-Type: application/pdf; name="PO-0042.pdf"',
    'Content-Disposition: attachment; filename="PO-0042.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    'JVBERi0xLjQK',
    '--outer--',
  ].join('\r\n');
  const p3 = parseRawEmail(nested);
  assert.match(p3.text_body, /Expected delivery: Dec 28, 2026/);
  assert.doesNotMatch(p3.text_body, /JVBERi0/);
});

test('handleOrderEmail always forwards on Medusa outage or missing secrets, and rejects if unconfigured with no forward', async () => {
  const raw = 'From: orders@jofran.com\r\nSubject: Order #SO-1\r\nMessage-ID: <m1@jofran.com>\r\n\r\nExpected delivery: Dec 22, 2026';

  // 1. Happy path: forwards AND posts to Medusa
  const posted = [];
  const f1 = fakeMessage(raw);
  await handleOrderEmail(
    f1.message,
    { MEDUSA_BACKEND_URL: 'https://medusa.example', MEDUSA_ADMIN_KEY: 'sk_test', FORWARD_TO_EMAIL: 'office@sunnyandranney.com' },
    async (url, init) => {
      posted.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ id: 'inmail_1', created: true }), { status: 201 });
    }
  );
  assert.deepEqual(f1.forwarded, ['office@sunnyandranney.com']);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.from_email, 'orders@jofran.com');

  // 2. Medusa 500 error: email STILL forwarded so nothing is lost
  const f2 = fakeMessage(raw);
  await handleOrderEmail(
    f2.message,
    { MEDUSA_BACKEND_URL: 'https://medusa.example', MEDUSA_ADMIN_KEY: 'sk_test', FORWARD_TO_EMAIL: 'office@sunnyandranney.com' },
    async () => new Response('upstream down', { status: 500 })
  );
  assert.deepEqual(f2.forwarded, ['office@sunnyandranney.com']);

  // 3. Missing Medusa keys WITH forward: still forwards
  const f3 = fakeMessage(raw);
  await handleOrderEmail(f3.message, { FORWARD_TO_EMAIL: 'office@sunnyandranney.com' });
  assert.deepEqual(f3.forwarded, ['office@sunnyandranney.com']);

  // 4. Missing Medusa keys WITHOUT forward: rejects instead of silently dropping
  const f4 = fakeMessage(raw);
  await assert.rejects(() => handleOrderEmail(f4.message, {}), /missing MEDUSA_BACKEND_URL/i);
  assert.equal(f4.rejected.length, 1);
});

test('stripHtml converts table and paragraph HTML cleanly into text lines', () => {
  const html = '<html><body><style>.a{color:red}</style><p>PO-0042</p><table><tr><td>SKU: JF-2190</td><td>Qty 2</td></tr></table></body></html>';
  const text = stripHtml(html);
  assert.doesNotMatch(text, /color:red/);
  assert.match(text, /PO-0042/);
  assert.match(text, /SKU: JF-2190/);
});

test('orderEmailStats, emailHasDateChange, and emailBadgeInfo reflect missing POs, PO item diffs, dates, and other mail', () => {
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
    matched_po: { id: 'po_1', display_number: 'PO-0042', status: 'ordered', expected_on: '2026-12-18', vendor_confirmation: 'SO-1', vendor_name: 'Jofran' },
    po_mismatch_count: 0,
  };
  const itemDiff = {
    ...base,
    id: 'e3',
    status: 'needs_review',
    purchase_order_id: 'po_3',
    matched_po: { id: 'po_3', display_number: 'PO-0044', status: 'ordered', expected_on: '2026-12-22', vendor_confirmation: 'SO-1', vendor_name: 'Jofran' },
    items: [{ sku: 'JF-2190', title: 'Console', quantity: 4, unit_cost_cents: 40000, variant_id: 'var_1', in_catalog: true, po_match: 'qty_differs', po_quantity: 2 }],
    po_mismatch_count: 1,
  };
  const readyConfirm = {
    ...base,
    id: 'e4',
    status: 'needs_review',
    purchase_order_id: 'po_4',
    matched_po: { id: 'po_4', display_number: 'PO-0045', status: 'ordered', expected_on: '2026-12-22', vendor_confirmation: 'SO-1', vendor_name: 'Jofran' },
    po_mismatch_count: 0,
  };
  const matched = {
    ...base,
    id: 'e5',
    status: 'matched',
    purchase_order_id: 'po_2',
    matched_po: { id: 'po_2', display_number: 'PO-0041', status: 'ordered', expected_on: '2026-12-22', vendor_confirmation: 'SO-1', vendor_name: 'Jofran' },
  };
  const otherMail = {
    ...base,
    id: 'e6',
    status: 'ignored',
    reviewed_by: null,
    purchase_order_id: null,
    matched_po: null,
  };

  assert.equal(emailNeedsPo(missingPo), true);
  assert.equal(emailNeedsPo(dateUpdate), false);
  // No PO means emailHasDateChange MUST return false
  assert.equal(emailHasDateChange(missingPo), false);
  assert.equal(emailHasDateChange(dateUpdate), true);
  assert.equal(emailHasDateChange(matched), false);
  assert.equal(emailMissingCatalogCount(missingPo), 1);
  assert.equal(emailPoMismatchCount(itemDiff), 1);

  assert.equal(emailBadgeInfo(missingPo).label, 'Not in system yet');
  assert.equal(emailBadgeInfo(itemDiff).label, 'Items differ');
  assert.equal(emailBadgeInfo(dateUpdate).label, 'New delivery date');
  assert.equal(emailBadgeInfo(readyConfirm).label, 'Ready to confirm');
  assert.equal(emailBadgeInfo(matched).label, 'Verified');
  assert.equal(emailBadgeInfo(otherMail).label, 'Other mail');

  const stats = orderEmailStats([missingPo, dateUpdate, itemDiff, readyConfirm, matched, otherMail]);
  assert.deepEqual(stats, {
    total: 6,
    needs_review: 4,
    missing_po: 1,
    date_updates: 1,
    missing_items: 1,
    item_mismatches: 1,
    matched: 1,
    ignored: 0,
    other_mail: 1,
  });
  assert.equal(orderEmailAttentionCount(stats), 1);
  assert.equal(orderEmailAttentionCount({ ...stats, needs_review: 0 }), 0);
});

test('Make the PO is offered for an order confirmation with something the store carries', () => {
  const confirmation = {
    kind: 'order_confirmation',
    status: 'needs_review',
    vendor_id: 'vnd_1',
    applied_at: null,
    items: [{ sku: 'KIM-3PC', title: 'Kimpton Sofa', quantity: 2, unit_cost_cents: 95000, variant_id: 'var_1', in_catalog: true }],
  };
  assert.equal(emailCanMakePo(confirmation), true);
  assert.equal(emailCanMakePo({ ...confirmation, kind: 'shipping_notice' }), false);
  assert.equal(emailCanMakePo({ ...confirmation, vendor_id: null }), false);
  assert.equal(emailCanMakePo({ ...confirmation, applied_at: '2026-12-14T16:00:00Z' }), false);
  assert.equal(emailCanMakePo({ ...confirmation, status: 'matched' }), false);
  assert.equal(emailCanMakePo({ ...confirmation, items: [{ ...confirmation.items[0], quantity: null }] }), false);
  assert.equal(emailCanMakePo({ ...confirmation, items: [{ ...confirmation.items[0], in_catalog: false, variant_id: null }] }), false);
});

test('an email that made its PO by itself says so, and what is left to add', () => {
  const po = { id: 'po_1', display_number: 'PO-0031', status: 'ordered', expected_on: '2027-01-09', vendor_confirmation: 'SO-55120', vendor_name: 'Elements' };
  const email = {
    id: 'inmail_1', message_id: 'm', from_email: 'orders@elements.example', from_name: null, subject: 'Order Confirmation SO-55120',
    received_at: '2026-12-14T16:00:00Z', kind: 'order_confirmation', status: 'needs_review', vendor_id: 'vnd_1', vendor_name: 'Elements',
    purchase_order_id: 'po_1', parsed_po_numbers: [], confirmation_number: 'SO-55120', expected_on: '2027-01-09', expected_raw: 'Jan 9, 2027',
    carrier: null, tracking_number: null, applied_at: '2026-12-14T16:00:01Z', applied_by: 'order-email', reviewed_at: null, reviewed_by: null, notes: null,
    items: [
      { sku: 'KIM-3PC', title: 'Kimpton Sofa', quantity: 2, unit_cost_cents: 95000, variant_id: 'var_1', in_catalog: true, po_match: 'matched', po_quantity: 2 },
      { sku: 'NEW-7731', title: 'Rattan Floor Basket', quantity: 4, unit_cost_cents: 2200, variant_id: null, in_catalog: false, po_match: 'unmatched_sku', po_quantity: null },
    ],
    po_mismatch_count: 1, matched_po: po, candidate_pos: [],
  };
  assert.equal(emailMadePo(email), true);
  assert.equal(emailMadePo({ ...email, applied_by: 'buyer@sunnyandranney.com' }), false);
  assert.deepEqual(emailBadgeInfo(email), { label: 'New items to add', cls: 'badge-pending' });
  assert.deepEqual(emailBadgeInfo({ ...email, status: 'matched' }), { label: 'Verified', cls: 'badge-approved' });
});
