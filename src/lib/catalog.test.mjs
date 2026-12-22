import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  centsToDollars,
  dollarsToCents,
  formatPriceRange,
  productStatusBadge,
  slugifyHandle,
  taxClassOptions,
} from './catalog.ts';
import { MEDUSA_PATH } from './medusa-admin.ts';
import { toDrawerCart } from './medusa-store.ts';
import { resolveLegacyRedirect } from './redirects.ts';
import { parseCookies } from './store-cookies.ts';
import { getCollectionByHandle, getProductByHandle } from './storefront.ts';
import { POST as cartPost } from '../pages/api/cart.ts';
import { POST as checkoutPost } from '../pages/api/checkout.ts';
import { GET as accountGet, POST as accountPost } from '../pages/api/account.ts';
import { GET as stockGet } from '../pages/api/stock.ts';
import { ALL as adminMedusaAll } from '../pages/api/admin/medusa/[...path].ts';
import shopRedirectWorker from '../../workers/shop-redirect/src/index.ts';

const ADMIN_PAGES = new URL('../pages/admin/', import.meta.url);
const SITE_PAGES = new URL('../pages/', import.meta.url);

const MEDUSA_ENV = {
  CATALOG_SOURCE: 'medusa',
  MEDUSA_BACKEND_URL: 'https://medusa.example',
  MEDUSA_PUBLISHABLE_KEY: 'pk_test_123',
};

const SAMPLE_CART = {
  id: 'wcart_1',
  status: 'open',
  email: 'shopper@example.com',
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
};

async function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

function getSetCookies(res) {
  return typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
}

test('slugifyHandle normalizes titles cleanly', () => {
  assert.equal(slugifyHandle('Roswell Linen Swivel Chair - FH'), 'roswell-linen-swivel-chair-fh');
  assert.equal(slugifyHandle('  Scrubbly™ Sponge (2-Pack)  '), 'scrubbly-sponge-2-pack');
});

test('dollarsToCents, centsToDollars, formatPriceRange, productStatusBadge, and taxClassOptions', () => {
  assert.equal(dollarsToCents('1295.00'), 129500);
  assert.equal(dollarsToCents('$1,295.5'), 129550);
  assert.equal(dollarsToCents('38'), 3800);
  assert.equal(dollarsToCents(''), null);
  assert.equal(dollarsToCents('abc'), null);
  assert.equal(centsToDollars(129500), '1295.00');
  assert.equal(centsToDollars(null), '');
  assert.equal(formatPriceRange(3800, 3800), '$38.00');
  assert.equal(formatPriceRange(129500, 139500), '$1,295.00 to $1,395.00');
  assert.equal(productStatusBadge('published').label, 'Active');
  assert.equal(productStatusBadge('draft').label, 'Draft');
  assert.deepEqual(
    taxClassOptions({ standard: 7.75, food: 3.75, exempt: 0 }).map((o) => o.label),
    ['Standard (7.75%)', 'Food & beverage (3.75%)', 'Tax-exempt (0%)'],
  );
  assert.deepEqual(
    taxClassOptions(undefined).map((o) => o.label),
    ['Standard', 'Food & beverage', 'Tax-exempt'],
  );
});

test('parseCookies handles malformed percent-encoding without throwing', () => {
  const parsed = parseCookies('sr_cart_id=wcart_123; broken=%E0%A4%A; other=hello%20world');
  assert.equal(parsed.sr_cart_id, 'wcart_123');
  assert.equal(parsed.broken, '%E0%A4%A');
  assert.equal(parsed.other, 'hello world');
});

test('resolveLegacyRedirect and shop-redirect worker cover a full Shopify sitemap fixture', async () => {
  const handles = {
    'scrubbly™-sponge': 'scrubbly-sponge',
    'old-chair-slug': 'roswell-linen-swivel',
  };
  const sitemapCases = [
    ['/products/walnut-table', '/shop/walnut-table/'],
    ['/collections/living-room/products/walnut-table', '/shop/walnut-table/'],
    ['/products/scrubbly%E2%84%A2-sponge', '/shop/scrubbly-sponge/'],
    ['/products/old-chair-slug', '/shop/roswell-linen-swivel/'],
    ['/collections/seating', '/shop/?collection=seating'],
    ['/collections/outdoor', '/shop/?collection=outdoor'],
    ['/collections/all', '/shop/'],
    ['/collections/frontpage', '/shop/'],
    ['/collections/', '/shop/'],
    ['/products', '/shop/'],
    ['/pages/about-us', '/about/'],
    ['/pages/our-story', '/about/'],
    ['/pages/contact-us', '/visit/'],
    ['/pages/hours', '/visit/'],
    ['/pages/return-policy', '/return-policy/'],
    ['/pages/events', '/events/'],
    ['/policies/privacy-policy', '/privacy/'],
    ['/policies/refund-policy', '/return-policy/'],
    ['/policies/terms-of-service', '/terms/'],
    ['/blogs/news', '/about/'],
    ['/blogs/news/spring-market', '/about/'],
    ['/cart', '/checkout/'],
    ['/account/login', '/account/'],
    ['/account/register', '/account/'],
    ['/shop/walnut-table/', null],
    ['/checkout/', null],
  ];
  for (const [input, expected] of sitemapCases) {
    assert.equal(resolveLegacyRedirect(input, handles, { medusaMode: true }), expected, `medusaMode redirect for ${input}`);
  }

  // Before cutover, /cart and /account/login must NOT redirect to Medusa pages.
  assert.equal(resolveLegacyRedirect('/cart', handles, { medusaMode: false }), null);
  assert.equal(resolveLegacyRedirect('/account/login', handles, { medusaMode: false }), null);

  // Worker before cutover sends /cart/c/xyz to Shopify, and /products/walnut-table to sunnyandranney.com/shop/
  const beforeCart = await shopRedirectWorker.fetch(new Request('https://shop.sunnyandranney.com/cart/c/abc'));
  assert.equal(beforeCart.status, 301);
  assert.equal(beforeCart.headers.get('location'), 'https://store.sunnyandranney.com/cart/c/abc');

  const beforeProd = await shopRedirectWorker.fetch(new Request('https://shop.sunnyandranney.com/products/walnut-table'));
  assert.equal(beforeProd.status, 301);
  assert.equal(beforeProd.headers.get('location'), 'https://sunnyandranney.com/shop/walnut-table/');

  // Worker after cutover sends /account/login and /collections/seating to sunnyandranney.com
  const afterAcct = await shopRedirectWorker.fetch(
    new Request('https://shop.sunnyandranney.com/account/login'),
    { CATALOG_SOURCE: 'medusa' },
  );
  assert.equal(afterAcct.status, 301);
  assert.equal(afterAcct.headers.get('location'), 'https://sunnyandranney.com/account/');

  const afterCol = await shopRedirectWorker.fetch(
    new Request('https://shop.sunnyandranney.com/collections/seating'),
    { CATALOG_SOURCE: 'medusa' },
  );
  assert.equal(afterCol.status, 301);
  assert.equal(afterCol.headers.get('location'), 'https://sunnyandranney.com/shop/?collection=seating');
});

test('toDrawerCart maps Medusa WebCart into the CartDrawer contract pointing at /checkout/', () => {
  const drawer = toDrawerCart(SAMPLE_CART);
  assert.ok(drawer);
  assert.equal(drawer.checkoutUrl, '/checkout/');
  assert.equal(drawer.totalQuantity, 2);
  assert.equal(drawer.cost.subtotalAmount.amount, '76.00');
  assert.equal(drawer.lines.edges[0].node.merchandise.id, 'var_1');
});

test('/api/cart buyNow keeps existing bag intact and 5xx fetch preserves cart cookies', async () => {
  // buyNow uses sr_buy_now_cart_id and returns /checkout/?buy_now=1 without touching sr_cart_id
  await withMockFetch(
    async () => new Response(JSON.stringify({ cart: { ...SAMPLE_CART, id: 'wcart_buynow_9' } }), { status: 200 }),
    async () => {
      const req = new Request('https://sunnyandranney.com/api/cart/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'sunnyandranney.com',
          origin: 'https://sunnyandranney.com',
          cookie: 'sr_cart_id=wcart_existing; sr_cart_n=3',
        },
        body: JSON.stringify({ op: 'buyNow', merchandiseId: 'var_1', quantity: 1 }),
      });
      const res = await cartPost({ request: req, locals: { runtime: { env: MEDUSA_ENV } } });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ephemeralCheckoutUrl, '/checkout/?buy_now=1');
      const cookies = getSetCookies(res);
      assert.ok(cookies.some((c) => c.startsWith('sr_buy_now_cart_id=wcart_buynow_9;')));
      assert.ok(!cookies.some((c) => c.startsWith('sr_cart_id=')));
      assert.ok(!cookies.some((c) => c.startsWith('sr_cart_n=')));
    },
  );

  // 5xx on fetch returns 502 and does NOT clear sr_cart_id
  await withMockFetch(
    async () => new Response('upstream error', { status: 503 }),
    async () => {
      const req = new Request('https://sunnyandranney.com/api/cart/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'sunnyandranney.com',
          origin: 'https://sunnyandranney.com',
          cookie: 'sr_cart_id=wcart_existing',
        },
        body: JSON.stringify({ op: 'fetch' }),
      });
      const res = await cartPost({ request: req, locals: { runtime: { env: MEDUSA_ENV } } });
      assert.equal(res.status, 502);
      assert.equal(getSetCookies(res).length, 0);
    },
  );

  // 404 on fetch clears sr_cart_id cleanly
  await withMockFetch(
    async () => new Response(JSON.stringify({ cart: null }), { status: 404 }),
    async () => {
      const req = new Request('https://sunnyandranney.com/api/cart/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'sunnyandranney.com',
          origin: 'https://sunnyandranney.com',
          cookie: 'sr_cart_id=wcart_gone',
        },
        body: JSON.stringify({ op: 'fetch' }),
      });
      const res = await cartPost({ request: req, locals: { runtime: { env: MEDUSA_ENV } } });
      assert.equal(res.status, 200);
      const cookies = getSetCookies(res);
      assert.ok(cookies.some((c) => c.startsWith('sr_cart_id=;')));
    },
  );
});

test('/api/checkout gates on Medusa mode and clears only buy-now cookie on buy-now completion', async () => {
  // Disabled in Shopify mode -> 503
  const offReq = new Request('https://sunnyandranney.com/api/checkout/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: 'sunnyandranney.com', origin: 'https://sunnyandranney.com' },
    body: JSON.stringify({ action: 'get' }),
  });
  const offRes = await checkoutPost({ request: offReq, locals: { runtime: { env: {} } } });
  assert.equal(offRes.status, 503);

  // buy_now completion reads sr_buy_now_cart_id and clears only sr_buy_now_cart_id
  let forwardedCartId = '';
  await withMockFetch(
    async (_url, init) => {
      forwardedCartId = JSON.parse(String(init.body)).cart_id;
      return new Response(JSON.stringify({ order: { receipt_number: 'WEB-1001', email: 'a@b.com', pickup_location: 'store' } }), { status: 200 });
    },
    async () => {
      const req = new Request('https://sunnyandranney.com/api/checkout/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'sunnyandranney.com',
          origin: 'https://sunnyandranney.com',
          cookie: 'sr_cart_id=wcart_main; sr_buy_now_cart_id=wcart_fast',
        },
        body: JSON.stringify({ action: 'complete', buy_now: true }),
      });
      const res = await checkoutPost({ request: req, locals: { runtime: { env: MEDUSA_ENV } } });
      assert.equal(res.status, 200);
      assert.equal(forwardedCartId, 'wcart_fast');
      const cookies = getSetCookies(res);
      assert.ok(cookies.some((c) => c.startsWith('sr_buy_now_cart_id=;')));
      assert.ok(!cookies.some((c) => c.startsWith('sr_cart_id=;')));
    },
  );
});

test('/api/account and /api/stock respect Medusa mode and set/clear session cookies', async () => {
  const stockOff = await stockGet({
    url: new URL('https://sunnyandranney.com/api/stock/?handle=volcano-candle'),
    locals: { runtime: { env: {} } },
  });
  assert.equal((await stockOff.json()).source, 'shopify');

  const acctOff = await accountGet({
    request: new Request('https://sunnyandranney.com/api/account/'),
    locals: { runtime: { env: {} } },
  });
  assert.equal(acctOff.status, 503);

  await withMockFetch(
    async (url) => {
      if (String(url).includes('/store/catalog/stock')) {
        return new Response(JSON.stringify({ variants: { var_1: { available: 4, availableForSale: true } } }), { status: 200 });
      }
      return new Response(JSON.stringify({ token: 'sess_tok_xyz', customer: { id: 'cus_1', email: 'a@b.com' } }), { status: 200 });
    },
    async () => {
      const stockOn = await stockGet({
        url: new URL('https://sunnyandranney.com/api/stock/?handle=volcano-candle'),
        locals: { runtime: { env: MEDUSA_ENV } },
      });
      assert.equal(stockOn.status, 200);
      assert.equal((await stockOn.json()).variants.var_1.available, 4);

      const verifyReq = new Request('https://sunnyandranney.com/api/account/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: 'sunnyandranney.com', origin: 'https://sunnyandranney.com' },
        body: JSON.stringify({ action: 'verify_code', email: 'a@b.com', code: '123456' }),
      });
      const verifyRes = await accountPost({ request: verifyReq, locals: { runtime: { env: MEDUSA_ENV } } });
      assert.equal(verifyRes.status, 200);
      assert.ok(getSetCookies(verifyRes).some((c) => c.startsWith('sr_customer_session=sess_tok_xyz;')));
    },
  );
});

test('admin Medusa proxy pokes DEPLOY_COORDINATOR after product writes', async () => {
  let pokedWithSecret = '';
  const runtimeEnv = {
    MEDUSA_BACKEND_URL: 'https://medusa.example',
    MEDUSA_ADMIN_KEY: 'sk_admin_123',
    SYNC_SECRET: 'sync_secret_abc',
    DEPLOY_COORDINATOR: {
      idFromName: () => 'singleton-id',
      get: () => ({
        fetch: async (req) => {
          pokedWithSecret = req.headers.get('x-poke-secret') ?? '';
          return new Response('ok', { status: 200 });
        },
      }),
    },
  };

  await withMockFetch(
    async () => new Response(JSON.stringify({ product: { id: 'prod_1' }, price_book: { updated: true } }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    }),
    async () => {
      const req = new Request('https://admin.sunnyandranney.com/api/admin/medusa/catalog/products/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Oak Chair' }),
      });
      const res = await adminMedusaAll({
        request: req,
        params: { path: 'catalog/products' },
        locals: { admin: { email: 'owner@example.com', role: 'manager' }, runtime: { env: runtimeEnv } },
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.website_rebuild_queued, true);
      assert.equal(pokedWithSecret, 'sync_secret_abc');
    },
  );
});

test('storefront.ts returns null for unknown collection handles in Medusa mode and resolves redirected product handles', async () => {
  await withMockFetch(
    async () => new Response(JSON.stringify({
      products: [
        {
          id: 'prod_1',
          title: 'Oak Chair',
          handle: 'oak-chair',
          collectionHandle: 'seating',
          collectionTitle: 'Seating',
          tags: ['living-room'],
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      redirects: { 'old-oak-chair': 'oak-chair' },
      best_selling_handles: ['oak-chair'],
    }), { status: 200 }),
    async () => {
      const unknownCol = await getCollectionByHandle('does-not-exist', 20, MEDUSA_ENV);
      assert.equal(unknownCol, null);

      const knownCol = await getCollectionByHandle('seating', 20, MEDUSA_ENV);
      assert.equal(knownCol?.products.length, 1);

      const resolved = await getProductByHandle('old-oak-chair', MEDUSA_ENV);
      assert.equal(resolved?.id, 'prod_1');
    },
  );
});

test('product page removes Shopify checkout label and fetches live stock from /api/stock/', () => {
  const pdpSrc = readFileSync(new URL('shop/[handle].astro', SITE_PAGES), 'utf8');
  assert.doesNotMatch(pdpSrc, /Secure checkout via Shopify/i);
  assert.match(pdpSrc, /fetch\(`\/api\/stock\/\?handle=/);
});

test('admin product pages guard manager role, avoid inline handlers, and only call allowed Medusa proxy paths', () => {
  for (const file of ['buying/products/index.astro', 'buying/products/new.astro', 'buying/products/[id].astro']) {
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
