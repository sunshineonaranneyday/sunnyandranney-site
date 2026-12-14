export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { SoardProblem, chargesWaiting, sendReceipt } from '@/lib/soard-receipts';

/**
 * The "Bought at a store" page's SOARD card charges (src/lib/soard-receipts.ts).
 * GET: the charges still missing a receipt. POST { charge_id, receipt, name }:
 * the receipt onto the charge picked, recorded under the signed-in person.
 * Managers only, like the rest of buying.
 */
async function answer(run: () => Promise<unknown>): Promise<Response> {
  try {
    return json(await run());
  } catch (err) {
    if (err instanceof SoardProblem) return json({ error: err.message }, err.status);
    throw err;
  }
}

export const GET: APIRoute = async ({ locals }) => {
  const admin = requireRole(locals, 'manager');
  if (admin instanceof Response) return admin;
  return answer(async () => ({ charges: await chargesWaiting(locals.runtime.env) }));
};

export const POST: APIRoute = async ({ locals, request }) => {
  const admin = requireRole(locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(request);
  if (!body) return json({ error: 'Send a JSON object' }, 400);
  return answer(() => sendReceipt(locals.runtime.env, { charge_id: body.charge_id, receipt: body.receipt, name: body.name }, admin.email));
};
