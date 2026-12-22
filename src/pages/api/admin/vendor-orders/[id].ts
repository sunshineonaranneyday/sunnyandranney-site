import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem } from '@/lib/medusa-admin';
import { NoBrowser, buildOrder, sendOrder } from '@/lib/vendor-portals/order-parts';

export const prerender = false;

/**
 * The PO page's dealer-cart buttons, for managers: { action: 'build' } puts any lines not yet
 * in the vendor's cart there (Best: its quote); { action: 'send' } releases the quote to the
 * vendor's sales rep and marks the PO ordered.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  const poId = context.params.id ?? '';
  const body = await readJson(context.request);
  const action = body?.action;
  if (action !== 'build' && action !== 'send') return json({ error: 'Build or send?' }, 400);
  try {
    if (action === 'send') {
      const sent = await sendOrder(env, dbOf(context), poId, admin.email);
      return sent.ok ? json({ ok: true }) : json({ error: sent.error }, 409);
    }
    const built = await buildOrder(env, dbOf(context), poId);
    if (built.busy) return json({ error: 'It’s being built right now. Wait a minute, then reload.' }, 409);
    if (built.skipped) return json({ error: built.skipped }, 409);
    if (built.row?.status === 'failed') return json({ error: built.row.note }, 409);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof NoBrowser) return json({ error: err.message }, 503);
    if (err instanceof MedusaProblem) return json({ error: err.message }, 502);
    throw err;
  }
};
