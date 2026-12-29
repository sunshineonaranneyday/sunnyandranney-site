/// <reference types="astro/client" />
/// <reference path="../worker-configuration.d.ts" />

// Augment the auto-generated Env with secret env vars
// (set via CF dashboard or `wrangler secret`, not in wrangler.toml)
declare namespace Cloudflare {
  interface Env {
    SYNC_SECRET?: string;
    /** The internal-automation Shopify app (client credentials): products, publications, redirects. */
    SHOPIFY_CLIENT_ID?: string;
    SHOPIFY_CLIENT_SECRET?: string;
    CF_DEPLOY_HOOK_URL?: string;
    DEPLOY_COORDINATOR: DurableObjectNamespace;
    KIT_API_KEY?: string;
    GOOGLE_PLACES_API_KEY?: string;
    GOOGLE_PLACE_ID?: string;
    /** Service binding to the hours-sync Worker (workers/hours-sync) for live Google Places refreshes. */
    HOURS_SYNC?: Fetcher;
    /** Optional URL fallback for the hours-sync worker when the service binding isn't present (local dev). */
    HOURS_SYNC_URL?: string;
    /** GitHub PAT with Actions read/write on GITHUB_REPO; triggers apple-hours.yml on Check Apple now. */
    GITHUB_TOKEN?: string;
    /** Optional owner/repo override for the Apple Maps GitHub Action (defaults to sunshineonaranneyday/sunnyandranney-site). */
    GITHUB_REPO?: string;
    SHOPIFY_ADMIN_TOKEN?: string;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUD?: string;
    CF_ACCESS_EMAIL_AUD?: string;
    ADMIN_MANAGER_EMAILS?: string;
    ADMIN_EMAIL_EMAILS?: string;
    ADMIN_KIOSK_EMAILS?: string;
    ADMIN_KIOSK_SERVICE_TOKENS?: string;
    ADMIN_OWNER_EMAILS?: string;
    ADMIN_DEV_EMAIL?: string;
    GUSTO_ENV?: string;
    GUSTO_CLIENT_ID?: string;
    GUSTO_CLIENT_SECRET?: string;
    GUSTO_MCP_CLIENT_ID?: string;
    GUSTO_MCP_CLIENT_SECRET?: string;
    GUSTO_TOKEN_KEY?: string;
    /** Seals vendors' dealer portal passwords in D1 (src/lib/vendor-logins.mjs): 32 random bytes in base64. */
    VENDOR_LOGIN_KEY?: string;
    /** Medusa proves itself with this when it asks /api/vendor-login for a vendor's login: set once here and in Medusa Cloud. */
    VENDOR_LOGIN_READ_KEY?: string;
    /** The vendor-orders Worker (workers/vendor-orders): orders in vendors' dealer portals in a headless browser. */
    VENDOR_ORDERS?: import('@/lib/vendor-portals/order-parts').VendorOrdersWorker;
    /** The Medusa backend the buying and warehouse pages call, and its secret admin key. */
    MEDUSA_BACKEND_URL?: string;
    MEDUSA_ADMIN_KEY?: string;
    /**
     * The key SOARD's site (sunshineonaranneyday.com/api/store-receipts) takes to put a store-buy receipt on its
     * Mercury card charge: the store's buys go on SOARD's cards. The same secret is on the SOARD site.
     */
    STORE_RECEIPTS_KEY?: string;
    /** Photos uploaded for the weekly email (src/lib/sunny-side/photo-store.mjs). */
    PHOTOS?: R2Bucket;
    /**
     * The address the store's emails go from in Kit (Staci's, Peter 2026-11-16), added and confirmed as a
     * sending address in the Kit account. Kit's account is the charity's too, so without it Kit would
     * send them as the charity; the admin won't send without it. Not in the code: the repo is public.
     */
    KIT_SENDER?: string;
    /** Which Kit email template the weekly email goes on; the first "Starting point" when unset. */
    KIT_TEMPLATE_ID?: string;
    /** A stand-in Kit for local tests. Never set in production. */
    KIT_API_BASE?: string;
    /** The email-again worker's secret: it may call /api/email-again/, which sends the weekly email again to who didn't open it. */
    EMAIL_AGAIN_SECRET?: string;
    /** The charity's own database (soard-db), read for its kids (weekly email) and team photos (admin sidebar). Only ever read. */
    SOARD_DB?: D1Database;
    /** The site's own files, for reading the prerendered catalog from a server route. */
    ASSETS?: { fetch(input: Request | string | URL): Promise<Response> };
    /** sent.dm, which texts staff their schedule. */
    SENT_DM_API_KEY?: string;
    /** A stand-in sent.dm for local tests. Never set in production. */
    SENT_DM_API_BASE?: string;
    /** "1" sends with sent.dm's sandbox flag: checked, never delivered. */
    SENT_DM_SANDBOX?: string;
  }
}

type Runtime = import('@astrojs/cloudflare').Runtime<Cloudflare.Env>;

declare namespace App {
  interface Locals extends Runtime {
    /** Set by src/middleware.ts on /admin and /api/admin routes only. */
    admin?: import('@/lib/admin-auth').AdminIdentity;
  }
}
