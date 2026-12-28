// Worker bound to shop.sunnyandranney.com/*. Issues server-side 301s to the
// custom storefront at sunnyandranney.com using the shared redirect rules in
// src/lib/redirects.ts. Until CATALOG_SOURCE=medusa, cart/checkout/account paths
// pass through to store.sunnyandranney.com so in-flight Shopify carts complete.

import { resolveLegacyRedirect } from "../../../src/lib/redirects.ts";

const STOREFRONT_ORIGIN = "https://sunnyandranney.com";
const SHOPIFY_CHECKOUT_ORIGIN = "https://store.sunnyandranney.com";

// Path prefixes that stay on Shopify until Medusa cutover is turned on.
const SHOPIFY_PASSTHROUGH_PREFIXES = [
  "/cart/c/",
  "/cart/",
  "/checkouts/",
  "/checkout/",
  "/wallets/",
  "/account/",
  "/api/",
];

interface WorkerEnv {
  CATALOG_SOURCE?: string;
}

function shouldRouteToShopify(pathname: string): boolean {
  return SHOPIFY_PASSTHROUGH_PREFIXES.some((p) => pathname.startsWith(p));
}

export default {
  async fetch(request: Request, env?: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    // Collapse repeated slashes so a protocol-relative path like "//evil.com/x"
    // can't be resolved by the URL parser into an off-domain redirect target.
    const pathname = url.pathname.replace(/\/{2,}/g, "/");
    const medusaMode = env?.CATALOG_SOURCE?.trim().toLowerCase() === "medusa";

    if (!medusaMode && shouldRouteToShopify(pathname)) {
      const target = new URL(pathname + url.search + url.hash, SHOPIFY_CHECKOUT_ORIGIN);
      return new Response(null, {
        status: 301,
        headers: {
          Location: target.toString(),
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    // Leave active category resolution to the main site (always in sync with collections.json),
    // so this manually-deployed worker never 301s a disabled seasonal category to a 404.
    const mapped = resolveLegacyRedirect(pathname, {}, { medusaMode, activeCategoryHandles: [] });
    const destination = mapped
      ? new URL(mapped, STOREFRONT_ORIGIN)
      : new URL(pathname + url.search + url.hash, STOREFRONT_ORIGIN);

    if (mapped && url.search && !destination.search) {
      destination.search = url.search;
    }

    return new Response(null, {
      status: 301,
      headers: {
        Location: destination.toString(),
        "Cache-Control": "public, max-age=3600",
      },
    });
  },
};
