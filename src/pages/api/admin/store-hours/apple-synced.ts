export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';

/** Marks the currently shown store hours as updated in Apple Business Connect. */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  if (!body) return json({ error: 'Send a JSON object' }, 400);
  try {
    const data = await medusaJson<unknown>(context.locals.runtime.env, 'store-hours/apple-synced', {
      method: 'POST',
      body: { ...body, staff_id: admin.email },
    });
    return json(data);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
