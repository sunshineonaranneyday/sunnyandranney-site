import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import {
  listRegisterStaff,
  medusaConfigured,
  medusaJson,
  MedusaProblem,
  REGISTER_PIN_RE,
  REGISTER_ROLES,
  type RegisterStaffMember,
  type RegisterStaffRole,
} from '@/lib/medusa-admin';
import { hashPin, PIN_RE } from '@/lib/time-clock/pin.mjs';
import { createStaff, updateStaff } from '@/lib/time-clock/store';

export const prerender = false;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const body = await readJson(context.request);
  if (!body) return json({ error: 'Invalid request' }, 400);

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
  const hasPosField = typeof body.posEnabled === 'boolean';
  const posEnabled = body.posEnabled === true;
  const rawRole = typeof body.posRole === 'string' ? body.posRole : 'associate';
  const posRole: RegisterStaffRole = REGISTER_ROLES.has(rawRole as RegisterStaffRole)
    ? (rawRole as RegisterStaffRole)
    : 'associate';

  if (!name) return json({ error: 'Name is required.' }, 400);
  if (rawEmail && !EMAIL_RE.test(rawEmail)) return json({ error: 'That email does not look right.' }, 400);

  const isEditing = typeof body.id === 'string';
  const active = isEditing ? body.active === true : true;
  const wantPos = hasPosField && posEnabled && active;

  if (rawPin) {
    if (wantPos && !REGISTER_PIN_RE.test(rawPin)) {
      return json({ error: 'PIN must be 4 digits for POS and Warehouse.' }, 400);
    }
    if (!wantPos && !PIN_RE.test(rawPin)) {
      return json({ error: 'PIN must be 4 to 8 digits.' }, 400);
    }
  }

  const env = context.locals.runtime.env;
  const syncPos = hasPosField && medusaConfigured(env);

  // Check Medusa first before writing D1 when POS/Warehouse access is being changed,
  // so missing-PIN or Medusa-unreachable errors fail cleanly without partial saves.
  let existingRegister: RegisterStaffMember | undefined;
  if (syncPos) {
    try {
      const list = await listRegisterStaff(env);
      if (isEditing) {
        existingRegister = list.find((s) => s.staff_id === body.id);
      }
    } catch (err) {
      if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
      throw err;
    }

    if (wantPos && (!existingRegister || !existingRegister.has_pin) && !rawPin) {
      return json({ error: 'Enter a 4-digit PIN to turn on POS and Warehouse access.' }, 400);
    }
  }

  const pin = rawPin ? await hashPin(rawPin) : null;
  const email = rawEmail || null;
  const overtimeEligible = body.overtimeEligible === true;
  const db = dbOf(context);

  let staffId: string;
  if (isEditing) {
    staffId = body.id as string;
    const ok = await updateStaff(db, staffId, {
      name,
      email,
      overtimeEligible,
      active,
      storeStaff: body.storeStaff === true,
      pin,
    });
    if (!ok) return json({ error: 'Employee not found.' }, 404);
  } else {
    staffId = await createStaff(db, { name, email, overtimeEligible, pin });
  }

  if (syncPos) {
    try {
      if (wantPos) {
        if (!existingRegister) {
          await medusaJson(env, 'register-staff', {
            method: 'POST',
            body: {
              staff_id: staffId,
              display_name: name,
              role: posRole,
              ...(rawPin ? { pin: rawPin } : {}),
            },
          });
        } else {
          if (existingRegister.role !== posRole || existingRegister.display_name !== name) {
            await medusaJson(env, `register-staff/${existingRegister.id}/role`, {
              method: 'POST',
              body: { role: posRole, display_name: name },
            });
          }
          if (rawPin) {
            await medusaJson(env, `register-staff/${existingRegister.id}/pin`, {
              method: 'POST',
              body: { pin: rawPin },
            });
          }
        }
      } else if (existingRegister) {
        await medusaJson(env, `register-staff/${existingRegister.id}/deactivate`, {
          method: 'POST',
          body: {},
        });
      }
    } catch (err) {
      if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
      throw err;
    }
  }

  return json({ ok: true, id: staffId });
};
