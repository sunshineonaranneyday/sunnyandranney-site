export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireOwner } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';

/**
 * Owner-only 1-click Google Business Profile OAuth start.
 * Asks Medusa for a single-use PKCE authorization URL that redirects back to /admin/store-hours/.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireOwner(context.locals);
  if (admin instanceof Response) return admin;
  const returnTo = `${context.url.origin}/admin/store-hours/`;
  try {
    const started = await medusaJson<{ authorize_url: string }>(
      context.locals.runtime.env,
      'store-hours/google/start',
      {
        method: 'POST',
        body: { staff_id: admin.email, return_to: returnTo },
      },
    );
    return json(started);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
