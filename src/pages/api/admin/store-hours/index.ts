export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/**
 * Manager-checked proxy to Medusa's /admin/store-hours endpoint.
 * Attaches the last morning sync check from D1 (Google & weekly email + Apple Maps)
 * on both GET and POST, and records every save under the signed-in manager's email.
 */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  try {
    const data = await medusaJson<MedusaHoursPayload>(env, 'store-hours');
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env.DB, data, today);
    return json({ ...data, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};

export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  if (!body) return json({ error: 'Send a JSON object' }, 400);
  const env = context.locals.runtime.env;
  try {
    const saved = await medusaJson<MedusaHoursPayload>(env, 'store-hours', {
      method: 'POST',
      body: { ...body, staff_id: admin.email },
    });
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env.DB, saved, today);
    return json({ ...saved, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
