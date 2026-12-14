/**
 * Proxies public signed receipt pages (`GET /receipts/:token`) from the Medusa backend
 * so texted receipt links stay on sunnyandranney.com instead of sunnyandranney.medusajs.app.
 * Carriers filter 10DLC SMS links whose domain doesn't match the registered brand.
 *
 * Security notes:
 * - Validates token syntax strictly before touching Medusa (prevents path traversal / SSRF).
 * - Uses `redirect: 'manual'` so unexpected upstream redirects are never followed.
 * - Sets `Referrer-Policy: no-referrer` so the signed token never leaks in Referer headers
 *   when customers tap links inside the receipt (sunnyandranney.com, charity site, Google Maps).
 * - Sets `X-Robots-Tag: noindex, nofollow` and strict CSP (no scripts, no frames, no forms).
 */

/** Matches Medusa's `<base64url-payload>.<base64url-hmac-sha256>` token format (max 512 chars). */
export const RECEIPT_TOKEN = /^[A-Za-z0-9_-]{1,400}\.[A-Za-z0-9_-]{32,100}$/;

/** CSP matching the HTML produced by Medusa's `renderReceipt` (inline styles, DM Sans, store photos). */
export const RECEIPT_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  'img-src https://imagedelivery.net https://cdn.shopify.com data:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const BASE_SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

/** True when `token` matches the signed receipt token syntax and length cap. */
export function isReceiptToken(token) {
  return typeof token === 'string' && token.length <= 512 && RECEIPT_TOKEN.test(token);
}

function plain(message, status) {
  return new Response(message, {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Fetches a signed receipt HTML page from Medusa and returns a hardened HTTP Response.
 * @param {{ MEDUSA_BACKEND_URL?: string }} env
 * @param {string} token
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, method?: string }} [options]
 */
export async function fetchSignedReceipt(env, token, options = {}) {
  const { fetchImpl = fetch, timeoutMs = 15_000, method = 'GET' } = options;
  if (!isReceiptToken(token)) return plain('Receipt not found.', 404);

  const baseRaw = (env?.MEDUSA_BACKEND_URL ?? '').trim();
  if (!baseRaw) return plain("Receipts aren't connected yet.", 503);
  const base = baseRaw.replace(/\/+$/, '');
  const url = `${base}/receipts/${encodeURIComponent(token)}`;

  let upstream;
  try {
    upstream = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return plain(
      "Your receipt couldn't be loaded right now. Try again in a moment.",
      timedOut ? 504 : 502,
    );
  }

  if (upstream.status === 404) {
    return plain('Receipt not found.', 404);
  }

  const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
  if (upstream.status !== 200 || !contentType.startsWith('text/html')) {
    return plain("Your receipt couldn't be loaded right now. Try again in a moment.", 502);
  }

  const html = method === 'HEAD' ? null : await upstream.text();
  return new Response(html, {
    status: 200,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, max-age=300',
      'Content-Security-Policy': RECEIPT_CSP,
    },
  });
}
