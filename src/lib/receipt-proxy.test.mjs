import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import contact from '../content/settings/contact.json' with { type: 'json' };
import {
  RECEIPT_CSP,
  fetchSignedReceipt,
  isReceiptToken,
} from './receipt-proxy.mjs';

const VALID_TOKEN = 'c2FsZTpzYWxlXzAxSzEyMzQ1Njc4OTA.dGhpcy1pcy1hLXZhbGlkLTQzLWNoYXItaG1hYy1zaWc';

function makeLogger() {
  const warnings = [];
  const errors = [];
  return {
    warnings,
    errors,
    warn: (...args) => warnings.push(args.join(' ')),
    error: (...args) => errors.push(args.join(' ')),
  };
}

describe('receipt token validation and CSP', () => {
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
      `${'a'.repeat(401)}.${'b'.repeat(43)}`,
    ]) {
      assert.equal(isReceiptToken(bad), false, `expected invalid: ${bad}`);
    }
  });

  it('allows https product images from any host while blocking scripts and frames', () => {
    assert.match(RECEIPT_CSP, /img-src https: data:/);
    assert.match(RECEIPT_CSP, /default-src 'none'/);
    assert.match(RECEIPT_CSP, /frame-ancestors 'none'/);
  });
});

describe('fetchSignedReceipt', () => {
  it('returns branded HTML 404 without calling upstream for malformed tokens', async () => {
    let called = false;
    const logger = makeLogger();
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      '../etc/passwd',
      {
        logger,
        fetchImpl: async () => {
          called = true;
          return new Response('nope', { status: 200 });
        },
      },
    );
    assert.equal(called, false);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('content-security-policy'), RECEIPT_CSP);
    const html = await res.text();
    assert.match(html, /We couldn&#39;t find this receipt/);
    assert.ok(html.includes(contact.phone));
    assert.ok(html.includes(contact.email));
    assert.equal(logger.warnings.length, 0);
    assert.equal(logger.errors.length, 0);
  });

  it('returns branded HTML 503 with customer-friendly copy and logs when MEDUSA_BACKEND_URL is missing', async () => {
    const logger = makeLogger();
    const res = await fetchSignedReceipt({}, VALID_TOKEN, { logger });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    assert.doesNotMatch(html, /not connected|MEDUSA/i);
    assert.ok(html.includes(contact.phone));
    assert.equal(logger.errors.length, 1);
    assert.ok(!logger.errors[0].includes(VALID_TOKEN));
  });

  it('streams 200 HTML from Medusa with strict privacy and CSP headers', async () => {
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

  it('cancels upstream body and returns empty body for HEAD on valid receipts', async () => {
    let canceled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<html>ok</html>'));
      },
      cancel() {
        canceled = true;
      },
    });
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      {
        method: 'HEAD',
        fetchImpl: async () =>
          new Response(stream, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
      },
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '');
    assert.equal(canceled, true);
  });

  it('logs a warning (without the token) and returns branded 404 when Medusa returns 404', async () => {
    const logger = makeLogger();
    const res = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      {
        logger,
        fetchImpl: async () => new Response('Receipt not found.', { status: 404 }),
      },
    );
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(logger.warnings.length, 1);
    assert.ok(!logger.warnings[0].includes(VALID_TOKEN));
  });

  it('logs an error and returns branded 502 on redirects, non-HTML, or 5xx errors', async () => {
    for (const bad of [
      new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }),
      new Response('{"secret":1}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      new Response('boom', { status: 500 }),
    ]) {
      const logger = makeLogger();
      const res = await fetchSignedReceipt(
        { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
        VALID_TOKEN,
        { logger, fetchImpl: async () => bad },
      );
      assert.equal(res.status, 502);
      assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(logger.errors.length, 1);
      assert.ok(!logger.errors[0].includes(VALID_TOKEN));
    }
  });

  it('logs an error and returns branded 504 on timeout and 502 on network failure', async () => {
    const logger1 = makeLogger();
    const timeoutErr = new DOMException('Timed out', 'TimeoutError');
    const timedOut = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      { logger: logger1, fetchImpl: async () => { throw timeoutErr; } },
    );
    assert.equal(timedOut.status, 504);
    assert.equal(timedOut.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(logger1.errors.length, 1);
    assert.ok(!logger1.errors[0].includes(VALID_TOKEN));

    const logger2 = makeLogger();
    const netDown = await fetchSignedReceipt(
      { MEDUSA_BACKEND_URL: 'https://sunnyandranney.medusajs.app' },
      VALID_TOKEN,
      { logger: logger2, fetchImpl: async () => { throw new TypeError('fetch failed'); } },
    );
    assert.equal(netDown.status, 502);
    assert.equal(logger2.errors.length, 1);
    assert.ok(!logger2.errors[0].includes(VALID_TOKEN));
  });
});
