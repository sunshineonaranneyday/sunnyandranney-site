import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem } from '@/lib/medusa-admin';
import { NoBrowser, buildOrder, dropOrder, markByHand, sendOrder } from '@/lib/vendor-portals/order-parts';
import { readPortalOrder, workingOn } from '@/lib/vendor-portals/orders.mjs';

export const prerender = false;

const ACTIONS = ['build', 'send', 'mark', 'cancel', 'ordered', 'by_hand'] as const;
type Action = (typeof ACTIONS)[number];

/** Whether a build or send is still running on the PO's cart, for the PO page to wait on. */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const row = await readPortalOrder(dbOf(context), context.params.id ?? '');
  return json({ status: row?.status ?? null, working: workingOn(row), updated_at: row?.updated_at ?? null });
};

/**
 * The PO page's dealer-cart buttons, for managers:
 * - build: brings the vendor's cart (Best: its quote) in line with the PO;
 * - send: releases the quote to the vendor's sales rep and marks the PO ordered;
 * - mark: marks the PO ordered after a release Medusa didn't hear about;
 * - cancel / ordered: Cancel draft and Ordered another way, deleting the quote in the cart first;
 * - by_hand { line_id }: the buyer added that line in the cart themselves.
 * `saved: true` on a failure means the PO page's cart box now says why, so the page reloads.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  const db = dbOf(context);
  const poId = context.params.id ?? '';
  const body = await readJson(context.request);
  const action = body?.action as Action;
  if (!ACTIONS.includes(action)) return json({ error: 'Which step?' }, 400);
  try {
    if (action === 'send' || action === 'mark') {
      const sent: { ok: boolean; error?: string; saved?: boolean; moved?: string[] } = await sendOrder(env, db, poId, admin.email);
      return sent.ok ? json({ ok: true, moved: sent.moved ?? [] }) : json({ error: sent.error, saved: Boolean(sent.saved) }, 409);
    }
    if (action === 'cancel' || action === 'ordered') {
      const dropped: { ok: boolean; error?: string } = await dropOrder(env, db, poId, admin.email, action);
      return dropped.ok ? json({ ok: true }) : json({ error: dropped.error }, 409);
    }
    if (action === 'by_hand') {
      const lineId = typeof body?.line_id === 'string' ? body.line_id : '';
      const marked: { ok: boolean; error?: string } = await markByHand(env, db, poId, lineId);
      return marked.ok ? json({ ok: true }) : json({ error: marked.error }, 409);
    }
    const built = await buildOrder(env, db, poId);
    if (built.busy) return json({ error: 'It’s being worked on right now. This page updates when it’s done.', saved: true }, 409);
    if (built.skipped) return json({ error: built.skipped }, 409);
    if (built.row?.status === 'failed') return json({ error: built.row.note ?? 'Some lines didn’t go on. See each line.', saved: true }, 409);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof NoBrowser) return json({ error: err.message }, 503);
    if (err instanceof MedusaProblem) return json({ error: err.message }, 502);
    throw err;
  }
};
