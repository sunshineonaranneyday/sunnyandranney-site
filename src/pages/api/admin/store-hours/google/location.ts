export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireOwner } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';

/** Owner-only route to pick which Google Business Profile location to sync. */
export const POST: APIRoute = async (context) => {
  const admin = requireOwner(context.locals);
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  const locationName = typeof body?.location_name === 'string' ? body.location_name.trim() : '';
  if (!locationName) return json({ error: 'Choose a Google Business Profile location.' }, 400);
  try {
    const updated = await medusaJson<unknown>(context.locals.runtime.env, 'store-hours/google/location', {
      method: 'POST',
      body: { location_name: locationName, staff_id: admin.email },
    });
    return json(updated);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
