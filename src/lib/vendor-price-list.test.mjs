import assert from 'node:assert/strict';
import test from 'node:test';
import { GET, POST } from '../pages/api/admin/vendor-price-list/index.ts';
import { MOST_PRICE_LIST_BASE64, MOST_PRICE_LIST_BYTES } from './price-list-limits.mjs';

const env = { MEDUSA_BACKEND_URL: 'https://medusa.test', MEDUSA_ADMIN_KEY: 'sk_test' };
const manager = { email: 'manager@example.com', role: 'manager' };

async function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

const post = (body, admin = manager) =>
  POST({
    request: new Request('https://admin.sunnyandranney.com/api/admin/vendor-price-list/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    locals: { admin, runtime: { env } },
  });

const file = { code: 'bhf', file_name: 'Best Pricebook.xlsx', file_base64: 'UEsDBA==' };

test('the browser’s size check and the route’s agree, and fit Medusa’s 30mb body', () => {
  assert.equal(MOST_PRICE_LIST_BASE64, Math.ceil(MOST_PRICE_LIST_BYTES / 3) * 4);
  assert.ok(MOST_PRICE_LIST_BASE64 < 30_000_000);
});

test('only managers can load a price list', async () => {
  let called = false;
  await withMockFetch(async () => { called = true; return new Response('{}'); }, async () => {
    assert.equal((await post(file, { email: 'kiosk@example.com', role: 'kiosk' })).status, 403);
    assert.equal((await post(file, null)).status, 403);
  });
  assert.equal(called, false);
});

test('a price list needs a title code, a file, and a size Medusa takes', async () => {
  await withMockFetch(async () => { throw new Error('should not reach Medusa'); }, async () => {
    const noCode = await post({ ...file, code: 'b h' });
    assert.equal(noCode.status, 400);
    assert.equal((await noCode.json()).error, 'This vendor needs a title code first.');
    assert.equal((await post({ code: 'BHF', file_name: 'x.csv' })).status, 400);
    const big = await post({ ...file, file_base64: 'A'.repeat(MOST_PRICE_LIST_BASE64 + 4) });
    assert.equal(big.status, 413);
    assert.match((await big.json()).error, /over 20 MB/);
  });
});

test('a check goes to Medusa as a dry run under the manager’s name', async () => {
  let sent;
  await withMockFetch(
    async (url, init) => {
      sent = { url: String(url), init };
      return new Response(JSON.stringify({ saved: false, priced: 3 }), { status: 200 });
    },
    async () => {
      const res = await post({ ...file, dry_run: true });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { saved: false, priced: 3 });
    },
  );
  assert.equal(sent.url, 'https://medusa.test/admin/vendor-catalogs/BHF/price-list');
  assert.equal(sent.init.headers['X-Admin-Actor'], 'manager@example.com');
  assert.deepEqual(JSON.parse(sent.init.body), { file_name: 'Best Pricebook.xlsx', file_base64: 'UEsDBA==', dry_run: true });
});

test('Medusa’s own words reach the manager when it refuses a file', async () => {
  for (const [status, message] of [[422, 'No costs found in that file'], [404, 'No vendor has the code BHF']]) {
    await withMockFetch(async () => new Response(JSON.stringify({ message }), { status }), async () => {
      const res = await post(file);
      assert.equal(res.status, status);
      assert.equal((await res.json()).error, message);
    });
  }
  await withMockFetch(async () => new Response('<html>Bad gateway</html>', { status: 502 }), async () => {
    const res = await post(file);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error, 'Medusa answered 502');
  });
});

test('undo and the last load go to their own Medusa routes', async () => {
  const urls = [];
  await withMockFetch(
    async (url, init) => {
      urls.push(`${init?.method ?? 'GET'} ${url} ${init?.headers?.['X-Admin-Actor'] ?? ''}`.trim());
      return new Response(JSON.stringify({ restored: 2, kept: 0, load: null }), { status: 200 });
    },
    async () => {
      assert.equal((await post({ code: 'BHF', undo: true })).status, 200);
      const last = await GET({
        request: new Request('https://admin.sunnyandranney.com/api/admin/vendor-price-list/?code=BHF'),
        locals: { admin: manager, runtime: { env } },
      });
      assert.equal(last.status, 200);
    },
  );
  assert.deepEqual(urls, [
    'POST https://medusa.test/admin/vendor-catalogs/BHF/price-list/undo manager@example.com',
    'GET https://medusa.test/admin/vendor-catalogs/BHF/price-list',
  ]);
});
