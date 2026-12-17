import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '../../../../lib/admin-http.ts';
import { MedusaProblem, medusaFetch } from '../../../../lib/medusa-admin.ts';
import { MOST_PRICE_LIST_BASE64, TOO_BIG_MESSAGE } from '../../../../lib/price-list-limits.mjs';

export const prerender = false;

const VENDOR_CODE = /^[A-Z0-9]{2,8}$/;

/** Medusa's answer as the browser gets it: its JSON when it worked, its message when not. */
async function passOn(res: Response): Promise<Response> {
  const answer = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) return json({ error: typeof answer.message === 'string' ? answer.message : `Medusa answered ${res.status}` }, res.status);
  return json(answer);
}

async function ask(context: Parameters<APIRoute>[0], path: string, init: Parameters<typeof medusaFetch>[2]): Promise<Response> {
  try {
    return await passOn(await medusaFetch(context.locals.runtime.env, path, init));
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
}

/** GET /api/admin/vendor-price-list/?code=BHF: the vendor's last price list load. Managers only. */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const code = (new URL(context.request.url).searchParams.get('code') ?? '').trim().toUpperCase();
  if (!VENDOR_CODE.test(code)) return json({ error: 'This vendor needs a title code first.' }, 400);
  return ask(context, `vendor-catalogs/${code}/price-list`, {});
};

/**
 * POST /api/admin/vendor-price-list/: a vendor's price list from Admin > Vendors, as the vendor
 * sent it (Excel, CSV or PDF), passed to Medusa, which gives each item in the vendor's catalog
 * its cost and prices it at the vendor's markup. `dry_run` shows what it would do first; a load
 * is recorded under the signed-in manager and can be undone (`undo: true`). Managers only.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!VENDOR_CODE.test(code)) return json({ error: 'This vendor needs a title code first.' }, 400);
  if (body?.undo === true) return ask(context, `vendor-catalogs/${code}/price-list/undo`, { method: 'POST', body: {}, actor: admin.email });

  const fileName = typeof body?.file_name === 'string' ? body.file_name : '';
  const file = typeof body?.file_base64 === 'string' ? body.file_base64 : '';
  if (!fileName || !file) return json({ error: 'Pick the price list file.' }, 400);
  if (file.length > MOST_PRICE_LIST_BASE64) return json({ error: TOO_BIG_MESSAGE }, 413);
  return ask(context, `vendor-catalogs/${code}/price-list`, {
    method: 'POST',
    body: { file_name: fileName, file_base64: file, dry_run: body?.dry_run === true },
    actor: admin.email,
  });
};
