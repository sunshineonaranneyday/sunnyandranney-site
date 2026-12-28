import type { APIRoute } from 'astro';
import { dbOf } from '@/lib/admin-http';
import { MedusaProblem } from '@/lib/medusa-admin';
import { medusaIsAsking } from '@/lib/vendor-login-for-medusa.mjs';
import { NoBrowser, buildOrder } from '@/lib/vendor-portals/order-parts';

export const prerender = false;

/**
 * Medusa calls here when a paid special order lands on a vendor's draft PO (sunnyandranney-medusa:
 * lib/purchasing/portal-order.ts). For a vendor ordered through its dealer portal (Best), this
 * builds the PO into the vendor's cart in the headless browser, then answers. Medusa proves
 * itself with VENDOR_LOGIN_READ_KEY. The answer never carries a login.
 */
export const POST: APIRoute = async (context) => {
  const env = context.locals.runtime.env;
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  if (!(await medusaIsAsking(context.request.headers.get('authorization'), env))) return reply({ error: 'Not authorized' }, 401);
  const body = (await context.request.json().catch(() => null)) as { purchase_order_id?: unknown } | null;
  const poId = typeof body?.purchase_order_id === 'string' ? body.purchase_order_id.trim() : '';
  if (!poId) return reply({ error: 'Which purchase order?' }, 400);
  try {
    const result = await buildOrder(env, dbOf(context), poId);
    return reply({ status: result.row?.status ?? null, quote: result.row?.quote_number ?? null, skipped: result.skipped ?? null, busy: result.busy ?? false });
  } catch (err) {
    if (err instanceof NoBrowser) return reply({ error: err.message }, 503);
    if (err instanceof MedusaProblem) return reply({ error: err.message }, 502);
    console.error('vendor-order: building the dealer cart failed', err instanceof Error ? err.stack : err);
    return reply({ error: 'The dealer cart couldn’t be built. Build it from the PO page.' }, 500);
  }
};
