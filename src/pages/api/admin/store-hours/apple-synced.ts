export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/** Marks the currently shown store hours as updated in Apple Business Connect. */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  if (!body) return json({ error: 'Send a JSON object' }, 400);
  const env = context.locals.runtime.env;
  try {
    const data = await medusaJson<MedusaHoursPayload>(env, 'store-hours/apple-synced', {
      method: 'POST',
      body: { ...body, staff_id: admin.email },
    });
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env, data, today, context.url);
    return json({ ...data, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
