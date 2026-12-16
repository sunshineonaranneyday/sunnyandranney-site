import type { APIRoute } from 'astro';
import { json, requireRole } from '@/lib/admin-http';
import { listDirectoryUsers, medusaConfigured, MedusaProblem } from '@/lib/medusa-admin';

export const prerender = false;

/**
 * Returns active users from the configured Google Workspace domain(s) via Medusa
 * so Add employee can pick a domain user while still allowing manual entry for
 * people outside the Google domain.
 */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const env = context.locals.runtime.env;
  if (!medusaConfigured(env)) {
    return json({ configured: false, domains: [], users: [], errors: [] });
  }

  const refresh = new URL(context.request.url).searchParams.get('refresh') === '1';
  try {
    const result = await listDirectoryUsers(env, refresh);
    return json(result);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
