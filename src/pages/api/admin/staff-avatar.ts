import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { invalidateRegisterStaffAvatarCache } from '@/lib/admin/staff-avatars.mjs';
import {
  checkRegisterStaffPermission,
  isRegisterStaffId,
  listRegisterStaff,
  medusaConfigured,
  medusaJson,
  MedusaProblem,
  type RegisterStaffMember,
} from '@/lib/medusa-admin';

export const prerender = false;

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_CHARS = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 64;

/**
 * Sets or clears a staff member's custom headshot in Medusa (stored in Cloudflare Images
 * under `staff-avatars/` and shared with Admin iOS, POS iOS, and Warehouse iOS).
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const env = context.locals.runtime.env;
  if (!medusaConfigured(env)) {
    return json({ error: 'Photo uploads need Medusa connected.' }, 503);
  }

  const body = await readJson(context.request);
  if (!body) return json({ error: 'Invalid request.' }, 400);

  const registerStaffId = typeof body.registerStaffId === 'string' ? body.registerStaffId.trim() : '';
  if (!isRegisterStaffId(registerStaffId)) {
    return json({ error: 'Invalid staff ID.' }, 400);
  }

  const clear = body.clear === true;
  const photo = body.photo as { type?: unknown; data?: unknown } | undefined;
  if (!clear) {
    if (!photo || typeof photo.type !== 'string' || !ALLOWED_TYPES.has(photo.type)) {
      return json({ error: 'Choose a JPG, PNG, or WebP photo.' }, 400);
    }
    if (
      typeof photo.data !== 'string' ||
      photo.data.length < 100 ||
      photo.data.length > MAX_BASE64_CHARS ||
      !/^[A-Za-z0-9+/]+=*$/.test(photo.data)
    ) {
      return json({ error: 'Photo must be a valid image under 2 MB.' }, 400);
    }
  }

  const isOwner = Boolean(admin.owner);
  try {
    if (!isOwner) {
      const list = await listRegisterStaff(env);
      const existingRole = list.find((s) => s.id === registerStaffId)?.role ?? null;
      const perm = checkRegisterStaffPermission({ action: 'pin', existingRole, isOwner });
      if (!perm.ok) return json({ error: perm.error }, perm.status);
    }

    const res = await medusaJson<{ staff?: RegisterStaffMember }>(env, `register-staff/${registerStaffId}/avatar`, {
      method: 'POST',
      body: clear
        ? { clear: true, acted_by: admin.email }
        : { photo: { type: photo!.type, data: photo!.data }, acted_by: admin.email },
      actor: admin.email,
    });
    invalidateRegisterStaffAvatarCache();
    return json({ ok: true, staff: res.staff ?? null });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
