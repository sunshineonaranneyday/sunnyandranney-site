export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireOwner } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';

/** Owner-only route to disconnect the stored Google Business Profile OAuth connection. */
export const POST: APIRoute = async (context) => {
  const admin = requireOwner(context.locals);
  if (admin instanceof Response) return admin;
  try {
    const updated = await medusaJson<unknown>(context.locals.runtime.env, 'store-hours/google/disconnect', {
      method: 'POST',
      body: { staff_id: admin.email },
    });
    return json(updated);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
