import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import { listRegisterStaff, medusaConfigured, medusaJson } from '@/lib/medusa-admin';
import { executeStaffSave } from '@/lib/staff-pins.mjs';
import { hashPin } from '@/lib/time-clock/pin.mjs';
import { createStaff, deleteStaff, getStaff, restoreStaff, updateStaff } from '@/lib/time-clock/store';

export const prerender = false;

export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;

  const body = await readJson(context.request);
  if (!body) return json({ error: 'Invalid request' }, 400);

  const env = context.locals.runtime.env;
  const db = dbOf(context);
  const result = await executeStaffSave({
    body,
    admin,
    medusaEnabled: medusaConfigured(env),
    listRegisterStaff: () => listRegisterStaff(env),
    postMedusa: (path, payload) => medusaJson(env, path, { method: 'POST', body: payload, actor: admin.email }),
    hashPin,
    store: {
      getStaff: (id) => getStaff(db, id),
      createStaff: (input) => createStaff(db, input),
      updateStaff: (id, input) => updateStaff(db, id, input),
      deleteStaff: (id) => deleteStaff(db, id),
      restoreStaff: (previous) => restoreStaff(db, previous),
    },
  });

  return json(result.body, result.status);
};
