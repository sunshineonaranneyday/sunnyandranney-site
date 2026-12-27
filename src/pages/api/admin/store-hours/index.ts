export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';

/**
 * Manager-checked proxy to Medusa's /admin/store-hours endpoint.
 * Records every save under the signed-in manager's email.
 */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  try {
    const data = await medusaJson<unknown>(context.locals.runtime.env, 'store-hours');
    return json(data);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};

export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  if (!body) return json({ error: 'Send a JSON object' }, 400);
  try {
    const saved = await medusaJson<unknown>(context.locals.runtime.env, 'store-hours', {
      method: 'POST',
      body: { ...body, staff_id: admin.email },
    });
    return json(saved);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
