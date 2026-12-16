import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import type { Vendor } from '@/lib/buying';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { loginFor, loginKeyConfigured } from '@/lib/vendor-logins.mjs';
import { loginTestFor } from '@/lib/vendor-portals/index.mjs';
import { PortalError } from '@/lib/vendor-portals/session.mjs';

export const prerender = false;

/**
 * Signs in to a vendor's dealer portal with its saved login and reads its news and stock
 * lists, so a manager knows the login works and sees what the vendor can't supply. Sends back what the portal showed, never the login. A portal that
 * says no is an answer (200, ok: false); one that can't be reached is a 502.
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
  const test = loginTestFor(vendor.code);
  if (!test) return json({ error: `The admin can’t sign in to ${vendor.name}’s portal yet.` }, 400);

  let login: { username: string; password: string } | null;
  try {
    login = await loginFor(dbOf(context), env.VENDOR_LOGIN_KEY, vendorId);
  } catch {
    return json({ error: 'The saved password can’t be opened. Type it again and Save.' }, 409);
  }
  if (!login) return json({ error: 'Save the password first.' }, 400);

  try {
    return json({ ok: true, ...(await test(login)) });
  } catch (err) {
    if (err instanceof PortalError) return json({ ok: false, error: err.message });
    // Anything else is a bug or a dead network: log it (never the login) and keep the message plain.
    console.error(`vendor portal test for ${vendor.code} failed`, err instanceof Error ? err.stack : err);
    return json({ ok: false, error: `${vendor.name}’s portal couldn’t be reached. Try again in a minute.` }, 502);
  }
};
