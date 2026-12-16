import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORM_LIKE, nightlySyncRequest, runNightly } from './nightly-sync.mjs';

test('the nightly sync is a JSON POST with the shared secret, so the site’s cross-site check lets it in', () => {
  const { url, init } = nightlySyncRequest('https://sunnyandranney.com/api/sync-products/', 's3cret');
  assert.equal(url, 'https://sunnyandranney.com/api/sync-products/');
  assert.equal(init.method, 'POST');
  const type = String(init.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  // The first version sent no Content-Type and Astro answered 403 "Cross-site POST form submissions are forbidden".
  assert.ok(!FORM_LIKE.includes(type), `a form-like or missing Content-Type is refused (got "${type}")`);
  assert.equal(type, 'application/json');
  assert.equal(init.headers['x-sync-secret'], 's3cret');
  assert.doesNotThrow(() => JSON.parse(init.body));
});

test('every nightly job runs even when one before it fails, and the night reports what failed', async () => {
  const called = [];
  const fetchFn = async (url) => {
    called.push(url);
    if (url.includes('sync-products')) throw new TypeError('fetch failed');
    return new Response('{"checked":[]}', { status: url.includes('portals') ? 502 : 200 });
  };
  const out = { log: () => {}, error: () => {} };
  const failed = await runNightly(
    [
      { name: 'sync', url: 'https://sunnyandranney.com/api/sync-products/' },
      { name: 'vendor portals', url: 'https://sunnyandranney.com/api/vendor-portals-nightly/' },
      { name: 'later', url: undefined },
    ],
    's3cret',
    fetchFn,
    out,
  );
  assert.deepEqual(called, ['https://sunnyandranney.com/api/sync-products/', 'https://sunnyandranney.com/api/vendor-portals-nightly/']);
  assert.deepEqual(failed, ['sync unreachable', 'vendor portals 502']);
  assert.deepEqual(await runNightly([{ name: 'sync', url: 'https://x/' }], 's', async () => new Response('ok'), out), []);
});
