import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RECEIPT_CSP,
  fetchSignedReceipt,
  isReceiptToken,
} from './receipt-proxy.mjs';

const VALID_TOKEN = 'c2FsZTpzYWxlXzAxSzEyMzQ1Njc4OTA.dGhpcy1pcy1hLXZhbGlkLTQzLWNoYXItaG1hYy1zaWc';

describe('receipt token validation', () => {
  it('accepts valid base64url payload.signature tokens', () => {
    assert.equal(isReceiptToken(VALID_TOKEN), true);
  });

  it('rejects malformed, traversal, short-signature, or oversized tokens', () => {
    for (const bad of [
      '',
      'no-dot-token',
      'a.short',
      '../admin/orders.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'abc.def.ghi',
      'abc def.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      `${'a'.repeat(450)}.${'b'.repeat(70)}`,
    ]) {
      assert.equal(isReceiptToken(bad), false, `expected invalid: ${bad}`);
    }
  });
});

describe('fetchSignedReceipt', () => {
  it('returns 404 without calling upstream for malformed tokens', async () => {
    let called = false;
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      '../etc/passwd',
      {
        fetchImpl: async () => {
          called = true;
          return new Response('nope', { status: 200 });
        },
      },
    );
    assert.equal(called, false);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  });

  it('returns 503 when MEDUSA_BACKEND_URL is not configured', async () => {
    const res = await fetchSignedReceipt({}, VALID_TOKEN);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  it('forwards 200 HTML from Medusa with strict privacy and CSP headers', async () => {
    let fetchedUrl = '';
    let fetchedOpts = null;
    const html = '<!doctype html><html><body>Receipt R1-000042</body></html>';
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app/' },
      VALID_TOKEN,
      {
        fetchImpl: async (url, opts) => {
          fetchedUrl = String(url);
          fetchedOpts = opts;
          return new Response(html, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        },
      },
    );

    assert.equal(fetchedUrl, `https://sunnyandranney.medusajs.app/receipts/${VALID_TOKEN}`);
    assert.equal(fetchedOpts.redirect, 'manual');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), html);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'private, max-age=300');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-security-policy'), RECEIPT_CSP);
  });

  it('returns empty body for HEAD on valid receipts', async () => {
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      {
        method: 'HEAD',
        fetchImpl: async () =>
          new Response('<html>ok</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
      },
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '');
  });

  it('returns 404 when Medusa rejects the signature or sale is missing', async () => {
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      {
        fetchImpl: async () => new Response('Receipt not found.', { status: 404 }),
      },
    );
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  it('returns 502 on unexpected upstream redirects, non-HTML, or 5xx errors', async () => {
    for (const bad of [
      new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }),
      new Response('{"secret":1}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      new Response('boom', { status: 500 }),
    ]) {
      const res = await fetchSignedReceipt(
        { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
        VALID_TOKEN,
        { fetchImpl: async () => bad },
      );
      assert.equal(res.status, 502);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
  });

  it('returns 504 on timeout and 502 on network failure', async () => {
    const timeoutErr = new DOMException('Timed out', 'TimeoutError');
    const timedOut = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      { fetchImpl: async () => { throw timeoutErr; } },
    );
    assert.equal(timedOut.status, 504);

    const netDown = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      { fetchImpl: async () => { throw new TypeError('fetch failed'); } },
    );
    assert.equal(netDown.status, 502);
  });
});
