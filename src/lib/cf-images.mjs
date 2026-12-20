/**
 * Shared Cloudflare Images account constants and ID parsing.
 * Both the charity's site and the store's admin serve photos from this account
 * (allowed by ADMIN_CSP in src/lib/admin-csp.mjs).
 */

export const CF_ACCOUNT_HASH = 'ROYFuPmfN2vPS6mt5sCkZQ';
export const CF_ORIGIN = `https://imagedelivery.net/${CF_ACCOUNT_HASH}`;
export const CF_PREFIX = `${CF_ORIGIN}/`;

const CF_PROXY_RE = new RegExp(`^https?:\\/\\/[^/]+\\/cdn-cgi\\/imagedelivery\\/${CF_ACCOUNT_HASH}\\/`);
/** Named variants configured on this Cloudflare Images account. */
const NAMED_VARIANTS = new Set(['public', 'full', 'nav', 'footer', 'og']);

/**
 * Extracts a Cloudflare Images ID from direct `imagedelivery.net` or proxied
 * `/cdn-cgi/imagedelivery/` URLs belonging to our account, stripping any trailing
 * named variant or flexible transform (`w=...`).
 *
 * Returns '' for URLs outside our account (keeping rendered URLs inside ADMIN_CSP).
 * @param {unknown} src
 * @returns {string}
 */
export function cfImageId(src) {
  if (typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed) return '';
  let id = '';
  if (trimmed.startsWith(CF_PREFIX)) {
    id = trimmed.slice(CF_PREFIX.length);
  } else if (CF_PROXY_RE.test(trimmed)) {
    id = trimmed.replace(CF_PROXY_RE, '');
  } else {
    return '';
  }
  id = id.split(/[?#]/)[0].replace(/\/+$/, '');
  const lastSlash = id.lastIndexOf('/');
  if (lastSlash > 0) {
    const suffix = id.slice(lastSlash + 1);
    if (NAMED_VARIANTS.has(suffix) || suffix.includes('=')) {
      id = id.slice(0, lastSlash);
    }
  }
  return id && !id.includes('..') ? id : '';
}

/**
 * Extracts an explicit `trim=...` framing transform from a Cloudflare Images URL
 * belonging to our account, or returns '' if none is present.
 * @param {unknown} src
 * @returns {string}
 */
export function cfImageTrim(src) {
  if (typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed) return '';
  let rest = '';
  if (trimmed.startsWith(CF_PREFIX)) rest = trimmed.slice(CF_PREFIX.length);
  else if (CF_PROXY_RE.test(trimmed)) rest = trimmed.replace(CF_PROXY_RE, '');
  else return '';
  rest = rest.split(/[?#]/)[0].replace(/\/+$/, '');
  const lastSlash = rest.lastIndexOf('/');
  if (lastSlash <= 0) return '';
  const suffix = rest.slice(lastSlash + 1);
  const match = /(?:^|,)(trim=[^,]+)/.exec(suffix);
  return match ? match[1] : '';
}
