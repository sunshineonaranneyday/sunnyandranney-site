/**
 * Proxies public signed receipt pages (`GET /receipts/:token/`) from the Medusa backend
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

import contact from '../content/settings/contact.json' with { type: 'json' };

/** Matches Medusa's `<base64url-payload>.<base64url-hmac-sha256>` token format (up to 501 chars). */
export const RECEIPT_TOKEN = /^[A-Za-z0-9_-]{1,400}\.[A-Za-z0-9_-]{32,100}$/;

/** CSP matching Medusa's `renderReceipt` HTML (inline styles, DM Sans, any https product photo). */
export const RECEIPT_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  'img-src https: data:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const LOGO_URL =
  'https://imagedelivery.net/ROYFuPmfN2vPS6mt5sCkZQ/logo-tagline-light-bg/w=264,h=104,fit=scale-down';

const BASE_SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': RECEIPT_CSP,
};

/** True when `token` matches the signed receipt token syntax (max 501 chars). */
export function isReceiptToken(token) {
  return typeof token === 'string' && RECEIPT_TOKEN.test(token);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderErrorHtml(heading, detail) {
  const phone = escapeHtml(contact.phone);
  const phoneHref = escapeHtml(`tel:+1${String(contact.phone).replace(/\D/g, '')}`);
  const email = escapeHtml(contact.email);
  const address = escapeHtml(`${contact.address}, ${contact.city}, ${contact.state} ${contact.zip}`);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(heading)} | Sunny &amp; Ranney</title>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,600;9..40,700&amp;display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:24px 16px;background:#FAF7F2;color:#1F1E1C;font-family:'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<main style="max-width:440px;margin:32px auto;background:#FFFFFF;border:1px solid #E7E1D7;border-radius:18px;padding:32px 24px;text-align:center">
<a href="https://sunnyandranney.com/" style="display:inline-block;margin-bottom:20px"><img src="${LOGO_URL}" width="132" height="52" alt="Sunny &amp; Ranney" style="display:block;border:0;height:auto;max-width:132px"></a>
<h1 style="margin:0 0 10px;font-size:22px;line-height:1.25;font-weight:700;color:#1F1E1C">${escapeHtml(heading)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:#57534C">${escapeHtml(detail)}</p>
<p style="margin:0 0 22px;font-size:15px;line-height:1.75;color:#1F1E1C">
<a href="${phoneHref}" style="color:#1A6580;font-weight:600;text-decoration:underline">${phone}</a><br>
<a href="mailto:${email}" style="color:#1A6580;font-weight:600;text-decoration:underline">${email}</a>
</p>
<a href="https://sunnyandranney.com/" style="display:inline-block;background:#1F1E1C;color:#FFFFFF;font-size:14px;font-weight:600;padding:11px 20px;border-radius:999px;text-decoration:none">Visit sunnyandranney.com</a>
<p style="margin:24px 0 0;font-size:12.5px;line-height:1.5;color:#6E685E">${address}</p>
</main>
</body>
</html>`;
}

function errorPage(status, heading, detail, method) {
  return new Response(method === 'HEAD' ? null : renderErrorHtml(heading, detail), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

const NOT_FOUND_COPY = {
  heading: "We couldn't find this receipt",
  detail: `Check the link from your text message, or reach out to Sunny & Ranney at ${contact.phone} and we'll send it again.`,
};

const UNAVAILABLE_COPY = {
  heading: "We couldn't load your receipt right now",
  detail: `Try refreshing in a moment, or reach out to Sunny & Ranney at ${contact.phone} and we'll send a copy.`,
};

/**
 * Fetches a signed receipt HTML page from Medusa and returns a hardened HTTP Response.
 * @param {{ MEDUSA_BACKEND_URL?: string }} env
 * @param {string} token
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, method?: string, logger?: Pick<Console, 'warn' | 'error'> }} [options]
 */
export async function fetchSignedReceipt(env, token, options = {}) {
  const { fetchImpl = fetch, timeoutMs = 15_000, method = 'GET', logger = console } = options;
  if (!isReceiptToken(token)) {
    return errorPage(404, NOT_FOUND_COPY.heading, NOT_FOUND_COPY.detail, method);
  }

  const baseRaw = (env?.MEDUSA_BACKEND_URL ?? '').trim();
  if (!baseRaw) {
    logger.error('[receipts] MEDUSA_BACKEND_URL is not configured');
    return errorPage(503, UNAVAILABLE_COPY.heading, UNAVAILABLE_COPY.detail, method);
  }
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
    const name = err instanceof Error ? err.name : 'Error';
    const timedOut = name === 'TimeoutError' || name === 'AbortError';
    logger.error(`[receipts] upstream fetch failed (${name})`);
    return errorPage(
      timedOut ? 504 : 502,
      UNAVAILABLE_COPY.heading,
      UNAVAILABLE_COPY.detail,
      method,
    );
  }

  if (upstream.status === 404) {
    await upstream.body?.cancel();
    logger.warn('[receipts] upstream returned 404 for well-formed token');
    return errorPage(404, NOT_FOUND_COPY.heading, NOT_FOUND_COPY.detail, method);
  }

  const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
  if (upstream.status !== 200 || !contentType.startsWith('text/html')) {
    await upstream.body?.cancel();
    logger.error(`[receipts] unexpected upstream response (status=${upstream.status}, content-type=${contentType || 'none'})`);
    return errorPage(502, UNAVAILABLE_COPY.heading, UNAVAILABLE_COPY.detail, method);
  }

  if (method === 'HEAD') {
    await upstream.body?.cancel();
    return new Response(null, {
      status: 200,
      headers: {
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, max-age=300',
      },
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
