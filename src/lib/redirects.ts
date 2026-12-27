/**
 * Permanent 301 redirects from old Shopify storefront URLs so every address in
 * Shopify's sitemap answers cleanly. Shared by Astro middleware and the
 * `shop.sunnyandranney.com` Cloudflare Worker so there is one source of truth.
 */

import { ACTIVE_CATEGORY_HANDLES, categoryPath } from './shop-categories.mjs';

const DEFAULT_ACTIVE_CATEGORIES = new Set(ACTIVE_CATEGORY_HANDLES);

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
  '/collections': '/shop/',
  '/collections/all': '/shop/',
  '/products': '/shop/',
};

const MEDUSA_ONLY_REDIRECTS: Record<string, string> = {
  '/cart': '/checkout/',
  '/account/login': '/account/',
  '/account/register': '/account/',
  '/account/recover': '/account/',
};

function safeHandleFallback(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface LegacyRedirectOptions {
  /** Only redirect /cart and /account/* to Medusa pages once Medusa catalog/checkout is enabled. */
  medusaMode?: boolean;
  /** Override active indexable category handles (defaults to enabled nav collections in collections.json). */
  activeCategoryHandles?: Iterable<string>;
}

/**
 * Returns the 301 redirect destination for a legacy Shopify path, or null if the path
 * isn't a legacy address. `handleRedirects` maps old Shopify handles (e.g. with TM
 * symbols, underscores, or previous slugs) to their current Medusa handle.
 */
export function resolveLegacyRedirect(
  pathname: string,
  handleRedirects: Record<string, string> = {},
  options: LegacyRedirectOptions = {},
): string | null {
  const normalized = pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  const lower = normalized.toLowerCase();

  if (STATIC_PAGE_REDIRECTS[lower]) {
    return STATIC_PAGE_REDIRECTS[lower];
  }

  if (options.medusaMode !== false && MEDUSA_ONLY_REDIRECTS[lower]) {
    return MEDUSA_ONLY_REDIRECTS[lower];
  }

  // /blogs or /blogs/:blog or /blogs/:blog/:article -> /about/
  if (lower === '/blogs' || lower.startsWith('/blogs/')) {
    return '/about/';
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

  // /collections/:handle -> /shop/category/:handle/ (only when active in collections.json)
  // or /shop/?collection=:handle for legacy/disabled/dynamic collection slugs
  const collectionMatch = normalized.match(/^\/collections\/([^/]+)$/i);
  if (collectionMatch) {
    const col = collectionMatch[1].toLowerCase();
    if (col === 'all' || col === 'frontpage') return '/shop/';
    const active = options.activeCategoryHandles
      ? new Set(options.activeCategoryHandles)
      : DEFAULT_ACTIVE_CATEGORIES;
    if (active.has(col)) return categoryPath(col);
    return `/shop/?collection=${encodeURIComponent(col)}`;
  }

  return null;
}
