import { defineMiddleware } from 'astro:middleware';
import { authenticate } from '@/lib/admin-auth';
import { ADMIN_CSP } from '@/lib/admin-csp.mjs';
import { adminHostRedirect, frontDoor, frontDoorPath, inScope } from '@/lib/admin-host.mjs';
import { isMedusaCatalogEnabled, medusaStoreFetch, type MedusaStoreEnv } from '@/lib/medusa-store';
import { resolveLegacyRedirect } from '@/lib/redirects';

let redirectMapCache: { at: number; map: Record<string, string> } | null = null;
async function loadHandleRedirects(env: MedusaStoreEnv): Promise<Record<string, string>> {
  if (!isMedusaCatalogEnabled(env)) return {};
  if (redirectMapCache && Date.now() - redirectMapCache.at < 5 * 60_000) return redirectMapCache.map;
  try {
    const res = await medusaStoreFetch(env, 'catalog/redirects', { timeoutMs: 3_000 });
    if (!res.ok) return redirectMapCache?.map ?? {};
    const data = (await res.json()) as { redirects?: Record<string, string> };
    redirectMapCache = { at: Date.now(), map: data.redirects ?? {} };
    return redirectMapCache.map;
  } catch {
    return redirectMapCache?.map ?? {};
  }
}

// Admin paths are matched case-insensitively and with repeated slashes made one (frontDoorPath), so
// a route can't be reached around this check by changing the URL's case. Handlers also check the role.

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  // admin-csp.mjs: where images may come from, with the reasons, and its test
  'Content-Security-Policy': ADMIN_CSP,
};

function deny(isApi: boolean, status: number, message: string): Response {
  const headers = new Headers(SECURITY_HEADERS);
  if (isApi) {
    headers.set('Content-Type', 'application/json');
    return new Response(JSON.stringify({ error: message }), { status, headers });
  }
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  return new Response(message, { status, headers });
}

export const onRequest = defineMiddleware(async (context, next) => {
  if (!context.isPrerendered) {
    const elsewhere = adminHostRedirect(context.url, context.request.method);
    if (elsewhere) return context.redirect(elsewhere, 302);
  }

  const path = frontDoorPath(context.url.pathname);
  const isApi = path.toLowerCase().startsWith('/api/');
  const host = context.url.hostname.toLowerCase();
  if (context.isPrerendered) return next();
  // The email address serves the weekly email and nothing else: not the store's own calls either.
  const door = frontDoor(host, path);
  if (door === 'refuse') return deny(isApi, 403, 'Not authorized');
  if (door === 'public' && (context.request.method === 'GET' || context.request.method === 'HEAD') && !isApi) {
    const env = (context.locals.runtime?.env ?? {}) as MedusaStoreEnv;
    const medusaMode = isMedusaCatalogEnabled(env);
    const needsHandleMap = /^\/(?:collections\/[^/]+\/)?products\//i.test(path);
    const handleMap = needsHandleMap ? await loadHandleRedirects(env) : {};
    const target = resolveLegacyRedirect(path, handleMap, { medusaMode });
    if (target) return context.redirect(target, 301);
  }
  if (door === 'public') return next();

  const identity = await authenticate(context.request, context.locals.runtime?.env ?? {});
  if (!identity) return deny(isApi, 403, 'Not authorized');
  // Decided here, before any page runs, so a page added later is closed to an email-only login.
  if (!inScope(identity, host, path)) return deny(isApi, 403, 'Not authorized');

  const method = context.request.method;
  if (method !== 'GET' && method !== 'HEAD') {
    if (context.request.headers.get('origin') !== context.url.origin) {
      return deny(isApi, 403, 'Cross-site request refused');
    }
  }

  context.locals.admin = identity;
  const response = await next();

  // _headers only covers static assets on Pages, so set these here.
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) secured.headers.set(name, value);
  return secured;
});
