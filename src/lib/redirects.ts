/**
 * Permanent 301 redirects from old Shopify storefront URLs so every address in
 * Shopify's sitemap answers cleanly after cutover. See spec/plan/README.md, step 9.
 */

const STATIC_PAGE_REDIRECTS: Record<string, string> = {
  '/pages/about': '/about/',
  '/pages/about-us': '/about/',
  '/pages/our-story': '/about/',
  '/pages/contact': '/visit/',
  '/pages/contact-us': '/visit/',
  '/pages/visit': '/visit/',
  '/pages/visit-us': '/visit/',
  '/pages/hours': '/visit/',
  '/pages/location': '/visit/',
  '/pages/return-policy': '/return-policy/',
  '/pages/returns': '/return-policy/',
  '/pages/shipping-policy': '/return-policy/',
  '/pages/events': '/events/',
  '/pages/privacy-policy': '/privacy/',
  '/pages/privacy': '/privacy/',
  '/pages/terms-of-service': '/terms/',
  '/pages/terms': '/terms/',
  '/policies/privacy-policy': '/privacy/',
  '/policies/refund-policy': '/return-policy/',
  '/policies/terms-of-service': '/terms/',
  '/policies/shipping-policy': '/return-policy/',
  '/cart': '/checkout/',
  '/account/login': '/account/',
  '/account/register': '/account/',
  '/account/recover': '/account/',
  '/collections': '/shop/',
  '/collections/all': '/shop/',
  '/products': '/shop/',
};

function safeHandleFallback(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Returns the 301 redirect destination for a legacy Shopify path, or null if the path
 * isn't a legacy address. `handleRedirects` maps old Shopify handles (e.g. with TM
 * symbols or underscores) to their sanitized Medusa handle.
 */
export function resolveLegacyRedirect(
  pathname: string,
  handleRedirects: Record<string, string> = {},
): string | null {
  const normalized = pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  const lower = normalized.toLowerCase();

  if (STATIC_PAGE_REDIRECTS[lower]) {
    return STATIC_PAGE_REDIRECTS[lower];
  }

  // /products/:handle or /collections/:col/products/:handle
  const productMatch = normalized.match(/^(?:\/collections\/[^/]+)?\/products\/([^/]+)$/i);
  if (productMatch) {
    let rawHandle = productMatch[1];
    try {
      rawHandle = decodeURIComponent(rawHandle);
    } catch {
      // Keep raw segment if percent-encoding is malformed.
    }
    const mapped =
      handleRedirects[rawHandle] ??
      handleRedirects[rawHandle.toLowerCase()] ??
      safeHandleFallback(rawHandle);
    return mapped ? `/shop/${encodeURIComponent(mapped)}/` : '/shop/';
  }

  // /collections/:handle -> /shop/?collection=:handle
  const collectionMatch = normalized.match(/^\/collections\/([^/]+)$/i);
  if (collectionMatch) {
    const col = collectionMatch[1].toLowerCase();
    if (col === 'all' || col === 'frontpage') return '/shop/';
    return `/shop/?collection=${encodeURIComponent(col)}`;
  }

  return null;
}
