import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import type { Vendor } from '@/lib/buying';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { loginKeyConfigured } from '@/lib/vendor-logins.mjs';
import { runPortalCheck } from '@/lib/vendor-portals/run';

export const prerender = false;

/**
 * Signs in to a vendor's dealer portal with its saved login, reads its news and stock lists,
 * and sends the register what they say, so a manager knows the login works and sees what the
 * vendor can't supply. Sends back what the portal showed, never the login. A portal that says
 * no is an answer (200, ok: false); one that can't be reached is a 502.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  if (!loginKeyConfigured(env)) return json({ error: 'Portal logins can’t be used until VENDOR_LOGIN_KEY is set.' }, 503);
  const body = await readJson(context.request);
  const vendorId = typeof body?.vendor_id === 'string' ? body.vendor_id : '';
  if (!vendorId) return json({ error: 'Which vendor?' }, 400);

  let vendor: Vendor | undefined;
  try {
    vendor = (await medusaJson<{ vendors: Vendor[] }>(env, 'purchasing/vendors')).vendors.find((v) => v.id === vendorId);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, 502);
    throw err;
  }
  if (!vendor) return json({ error: 'That vendor isn’t in the list.' }, 404);

  const result = await runPortalCheck(env, dbOf(context), vendor);
  if (!result.ok) return json({ ok: false, error: result.error }, result.status);
  return json(result);
};
