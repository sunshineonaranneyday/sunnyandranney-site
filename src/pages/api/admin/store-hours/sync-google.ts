export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';

/** Pushes the currently saved store hours to Google Business Profile via Medusa. */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const raw = await readJson(context.request).catch(() => null);
  const body = raw?.confirm_overwrite_google === true ? { confirm_overwrite_google: true } : {};
  try {
    const data = await medusaJson<unknown>(context.locals.runtime.env, 'store-hours/sync-google', {
      method: 'POST',
      body,
    });
    return json(data);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
