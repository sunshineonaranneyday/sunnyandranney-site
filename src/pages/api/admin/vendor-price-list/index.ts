import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaFetch } from '@/lib/medusa-admin';

export const prerender = false;

/** The biggest price list taken, as base64 (about 20 MB of file). */
const MOST_BASE64 = 28_000_000;

/**
 * POST /api/admin/vendor-price-list/: a vendor's price list from Admin > Vendors, as the vendor
 * sent it (Excel, CSV or PDF), passed to Medusa, which gives each item in the vendor's catalog
 * its cost and prices it at the vendor's markup. `dry_run` shows what it would do first.
 * Managers only.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  const fileName = typeof body?.file_name === 'string' ? body.file_name : '';
  const file = typeof body?.file_base64 === 'string' ? body.file_base64 : '';
  if (!/^[A-Z0-9]{2,8}$/.test(code)) return json({ error: 'This vendor needs a title code first.' }, 400);
  if (!fileName || !file) return json({ error: 'Pick the price list file.' }, 400);
  if (file.length > MOST_BASE64) return json({ error: 'That file is over 20 MB. Send the vendor’s Excel or CSV version instead.' }, 413);

  try {
    const res = await medusaFetch(context.locals.runtime.env, `vendor-catalogs/${code}/price-list`, {
      method: 'POST',
      body: { file_name: fileName, file_base64: file, dry_run: body?.dry_run === true },
      actor: admin.email,
    });
    const answer = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return json({ error: typeof answer.message === 'string' ? answer.message : `Medusa answered ${res.status}` }, res.status);
    return json(answer);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
