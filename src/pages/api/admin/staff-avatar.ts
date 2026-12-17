import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { invalidateRegisterStaffAvatarCache } from '@/lib/admin/load-avatars';
import {
  listRegisterStaff,
  medusaConfigured,
  medusaJson,
  type RegisterStaffMember,
} from '@/lib/medusa-admin';
import { executeStaffAvatar } from '@/lib/staff-pins.mjs';

export const prerender = false;

/**
 * Sets or clears a staff member's custom headshot in Medusa (stored in Cloudflare Images
 * under `staff-avatars/`).
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const env = context.locals.runtime.env;
  const body = await readJson(context.request);
  const result = await executeStaffAvatar({
    body,
    admin,
    medusaEnabled: medusaConfigured(env),
    listRegisterStaff: () => listRegisterStaff(env),
    postMedusa: (path, payload) =>
      medusaJson<{ staff?: RegisterStaffMember }>(env, path, {
        method: 'POST',
        body: payload,
        actor: admin.email,
      }),
  });
  if (result.status === 200) invalidateRegisterStaffAvatarCache();
  return json(result.body, result.status);
};
