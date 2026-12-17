import type { APIRoute } from 'astro';
import { json, requireRole } from '@/lib/admin-http';
import { loadStaffAvatars } from '@/lib/admin/load-avatars';

export const prerender = false;

/**
 * Lightweight `{ byId, byName }` avatar URL map for client-rendered views
 * (like Store Reports), so those pages render without blocking on Medusa.
 */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const avatars = await loadStaffAvatars(context.locals.runtime.env);
  return json(avatars.toClientMap(48));
};
