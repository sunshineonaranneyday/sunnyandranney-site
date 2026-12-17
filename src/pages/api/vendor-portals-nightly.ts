import type { APIRoute } from 'astro';
import type { Vendor } from '@/lib/buying';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { sameSecret } from '@/lib/secrets.mjs';
import { listLogins, loginKeyConfigured } from '@/lib/vendor-logins.mjs';
import { vendorsToCheck } from '@/lib/vendor-portals/index.mjs';
import { runPortalCheck } from '@/lib/vendor-portals/run';

export const prerender = false;

/**
 * POST /api/vendor-portals-nightly/: the deploy coordinator's nightly call (x-sync-secret,
 * the site's SYNC_SECRET). Checks every active vendor whose portal the admin reads and whose
 * login has a password, and sends the register what each portal lists, so a style Best
 * turned off shows "Off" by morning without anyone pressing Test login. Each outcome is saved
 * for Admin > Vendors. Answers 502 if any portal or register update failed, so the
 * coordinator's night shows it; never with a login.
 */
export const POST: APIRoute = async (context) => {
  const env = context.locals.runtime.env;
  if (!sameSecret(context.request.headers.get('x-sync-secret'), env.SYNC_SECRET)) return Response.json({ error: 'Not authorized' }, { status: 403 });
  if (!loginKeyConfigured(env)) return Response.json({ error: 'VENDOR_LOGIN_KEY isn’t set.' }, { status: 503 });

  const db = env.DB;
  let vendors: Vendor[];
  try {
    vendors = (await medusaJson<{ vendors: Vendor[] }>(env, 'purchasing/vendors')).vendors;
  } catch (err) {
    if (err instanceof MedusaProblem) return Response.json({ error: err.message }, { status: 502 });
    throw err;
  }
  const checked = [];
  for (const vendor of vendorsToCheck(vendors, await listLogins(db))) {
    const result = await runPortalCheck(env, db, vendor);
    checked.push(
      result.ok
        ? { code: vendor.code, ok: result.register.ok, register: result.register.line }
        : { code: vendor.code, ok: false, error: result.error },
    );
  }
  const failed = checked.filter((c) => !c.ok).length;
  console.log(`[vendor-portals-nightly] ${checked.length} checked, ${failed} failed`, JSON.stringify(checked));
  return Response.json({ checked }, { status: failed ? 502 : 200 });
};
