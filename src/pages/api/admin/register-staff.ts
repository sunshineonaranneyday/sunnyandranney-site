import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import {
  medusaJson,
  MedusaProblem,
  REGISTER_PIN_RE,
  REGISTER_ROLES,
  type RegisterStaffRole,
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
  const env = context.locals.runtime.env;

  try {
    if (action === 'pin') {
      const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
      if (!id || !/^[A-Za-z0-9_\-]+$/.test(id)) return json({ error: 'Invalid staff ID.' }, 400);
      if (!REGISTER_PIN_RE.test(pin)) return json({ error: 'PIN must be 4 digits.' }, 400);
      const res = await medusaJson(env, `register-staff/${id}/pin`, {
        method: 'POST',
        body: { pin },
      });
      return json(res);
    }

    if (action === 'role') {
      const role = typeof body.role === 'string' ? body.role : '';
      if (!id || !/^[A-Za-z0-9_\-]+$/.test(id)) return json({ error: 'Invalid staff ID.' }, 400);
      if (!REGISTER_ROLES.has(role as RegisterStaffRole)) {
        return json({ error: 'Choose associate, manager, or owner.' }, 400);
      }
      const res = await medusaJson(env, `register-staff/${id}/role`, {
        method: 'POST',
        body: { role },
      });
      return json(res);
    }

    if (action === 'deactivate') {
      if (!id || !/^[A-Za-z0-9_\-]+$/.test(id)) return json({ error: 'Invalid staff ID.' }, 400);
      const res = await medusaJson(env, `register-staff/${id}/deactivate`, {
        method: 'POST',
        body: {},
      });
      return json(res);
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
