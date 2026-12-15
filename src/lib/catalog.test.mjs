import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  centsToDollars,
  dollarsToCents,
  formatPriceRange,
  productStatusBadge,
  slugifyHandle,
} from './catalog.ts';
import { MEDUSA_PATH } from './medusa-admin.ts';
import { toDrawerCart } from './medusa-store.ts';
import { resolveLegacyRedirect } from './redirects.ts';

const ADMIN_PAGES = new URL('../pages/admin/', import.meta.url);

test('slugifyHandle normalizes titles cleanly', () => {
  assert.equal(slugifyHandle('Roswell Linen Swivel Chair - FH'), 'roswell-linen-swivel-chair-fh');
  assert.equal(slugifyHandle('  Scrubbly™ Sponge (2-Pack)  '), 'scrubbly-sponge-2-pack');
});

test('dollarsToCents and centsToDollars round-trip cleanly without float drift', () => {
  assert.equal(dollarsToCents('1295.00'), 129500);
  assert.equal(dollarsToCents('$1,295.5'), 129550);
  assert.equal(dollarsToCents('38'), 3800);
  assert.equal(dollarsToCents(''), null);
  assert.equal(dollarsToCents('abc'), null);
  assert.equal(centsToDollars(129500), '1295.00');
  assert.equal(centsToDollars(null), '');
});

test('formatPriceRange and productStatusBadge format display strings', () => {
  assert.equal(formatPriceRange(3800, 3800), '$38.00');
  assert.equal(formatPriceRange(129500, 139500), '$1,295.00 to $1,395.00');
  assert.equal(productStatusBadge('published').label, 'Active');
  assert.equal(productStatusBadge('draft').label, 'Draft');
});

test('resolveLegacyRedirect covers every old Shopify sitemap URL shape with 301 destinations', () => {
  assert.equal(resolveLegacyRedirect('/products/walnut-table'), '/shop/walnut-table/');
  assert.equal(resolveLegacyRedirect('/collections/living-room/products/walnut-table'), '/shop/walnut-table/');
  assert.equal(
    resolveLegacyRedirect('/products/scrubbly%E2%84%A2-sponge', { 'scrubbly™-sponge': 'scrubbly-sponge' }),
    '/shop/scrubbly-sponge/',
  );
  assert.equal(resolveLegacyRedirect('/collections/seating'), '/shop/?collection=seating');
  assert.equal(resolveLegacyRedirect('/collections/all'), '/shop/');
  assert.equal(resolveLegacyRedirect('/collections/'), '/shop/');
  assert.equal(resolveLegacyRedirect('/cart'), '/checkout/');
  assert.equal(resolveLegacyRedirect('/account/login'), '/account/');
  assert.equal(resolveLegacyRedirect('/pages/about-us'), '/about/');
  assert.equal(resolveLegacyRedirect('/pages/contact-us'), '/visit/');
  assert.equal(resolveLegacyRedirect('/policies/refund-policy'), '/return-policy/');
  assert.equal(resolveLegacyRedirect('/shop/walnut-table/'), null);
  assert.equal(resolveLegacyRedirect('/checkout/'), null);
});

test('toDrawerCart maps Medusa WebCart into the CartDrawer contract pointing at /checkout/', () => {
  const drawer = toDrawerCart({
    id: 'wcart_1',
    status: 'open',
    email: null,
    signed_in_email: null,
    customer_name: null,
    phone: null,
    fulfillment_method: 'pickup',
    pickup_location: 'store',
    shipping_address: null,
    lines: [
      {
        id: 'wline_1',
        variant_id: 'var_1',
        sku: 'SKU-1',
        quantity: 2,
        unit_price_cents: 3800,
        compare_at_cents: 4500,
        line_total_cents: 7600,
        available: 10,
        available_for_sale: true,
        variant_title: 'Default Title',
        product_id: 'prod_1',
        product_title: 'Volcano Candle',
        product_handle: 'volcano-candle',
        thumbnail: 'https://imagedelivery.net/x/y/public',
      },
    ],
    total_quantity: 2,
    subtotal_cents: 7600,
    tax_cents: 589,
    tax_rate_bps: 775,
    total_cents: 8189,
    gift_card: null,
    store_credit_available_cents: 0,
    use_store_credit: false,
    store_credit_applied_cents: 0,
    balance_due_cents: 8189,
    has_unavailable: false,
    payment_intent_id: null,
    sale_id: null,
    receipt_number: null,
  });
  assert.ok(drawer);
  assert.equal(drawer.checkoutUrl, '/checkout/');
  assert.equal(drawer.totalQuantity, 2);
  assert.equal(drawer.cost.subtotalAmount.amount, '76.00');
  assert.equal(drawer.lines.edges[0].node.merchandise.id, 'var_1');
});

test('admin product pages guard manager role, avoid inline handlers, and only call allowed Medusa proxy paths', () => {
  for (const file of ['products/index.astro', 'products/new.astro', 'products/[id].astro']) {
    const src = readFileSync(new URL(file, ADMIN_PAGES), 'utf8');
    assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/, `${file} must guard manager role`);
    const markup = src
      .replace(/^---[\s\S]*?\n---\s*\n/, '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    assert.doesNotMatch(markup, /<[a-z][^>]*\son[a-z]+\s*=/i, `${file} must not use inline HTML event handlers`);
  }
  const editorSrc = readFileSync(new URL('../components/admin/ProductEditor.astro', import.meta.url), 'utf8');
  const editorMarkup = editorSrc
    .replace(/^---[\s\S]*?\n---\s*\n/, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '');
  assert.doesNotMatch(editorMarkup, /<[a-z][^>]*\son[a-z]+\s*=/i, 'ProductEditor.astro must not use inline event handlers');
  for (const match of editorSrc.matchAll(/\/api\/admin\/medusa\/([^'"`\s?]+)/g)) {
    const staticPath = match[1].replace(/\$\{[^}]+\}/g, 'sample_id');
    assert.match(staticPath, MEDUSA_PATH, `ProductEditor calls disallowed proxy path ${match[1]}`);
  }
});
