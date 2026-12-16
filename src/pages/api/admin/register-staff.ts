import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import {
  checkRegisterStaffPermission,
  isRegisterRole,
  isRegisterStaffId,
  listRegisterStaff,
  medusaJson,
  MedusaProblem,
  REGISTER_PIN_RE,
} from '@/lib/medusa-admin';

export const prerender = false;

/**
 * Manages POS & Warehouse staff entries that aren't tied to a D1 employee row
 * (such as review accounts or staff added earlier directly in Medusa).
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const body = await readJson(context.request);
  if (!body) return json({ error: 'Invalid request' }, 400);

  const action = typeof body.action === 'string' ? body.action : '';
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (action !== 'pin' && action !== 'role' && action !== 'deactivate') {
    return json({ error: 'Unknown action.' }, 400);
  }
  if (!isRegisterStaffId(id)) return json({ error: 'Invalid staff ID.' }, 400);

  const env = context.locals.runtime.env;
  const isOwner = Boolean(admin.owner);

  try {
    // Verify current role before letting a non-owner touch an Owner record.
    let existingRole: string | null = null;
    if (!isOwner) {
      const list = await listRegisterStaff(env);
      existingRole = list.find((s) => s.id === id)?.role ?? null;
    }

    if (action === 'pin') {
      const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
      if (!REGISTER_PIN_RE.test(pin)) return json({ error: 'PIN must be 4 digits.' }, 400);
      const perm = checkRegisterStaffPermission({ action: 'pin', existingRole, isOwner });
      if (!perm.ok) return json({ error: perm.error }, perm.status);
      const res = await medusaJson(env, `register-staff/${id}/pin`, {
        method: 'POST',
        body: { pin, acted_by: admin.email },
        actor: admin.email,
      });
      return json(res);
    }

    if (action === 'role') {
      const role = typeof body.role === 'string' ? body.role : '';
      if (!isRegisterRole(role)) {
        return json({ error: 'Choose Associate, Manager, or Owner.' }, 400);
      }
      const perm = checkRegisterStaffPermission({
        action: 'role',
        existingRole,
        nextRole: role,
        isOwner,
      });
      if (!perm.ok) return json({ error: perm.error }, perm.status);
      const res = await medusaJson(env, `register-staff/${id}/role`, {
        method: 'POST',
        body: { role, acted_by: admin.email },
        actor: admin.email,
      });
      return json(res);
    }

    const perm = checkRegisterStaffPermission({ action: 'deactivate', existingRole, isOwner });
    if (!perm.ok) return json({ error: perm.error }, perm.status);
    const res = await medusaJson(env, `register-staff/${id}/deactivate`, {
      method: 'POST',
      body: { acted_by: admin.email },
      actor: admin.email,
    });
    return json(res);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
