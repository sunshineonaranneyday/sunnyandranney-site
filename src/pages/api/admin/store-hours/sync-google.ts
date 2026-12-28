export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/** Pushes the currently saved store hours to Google Business Profile via Medusa. */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const raw = await readJson(context.request).catch(() => null);
  const body = raw?.confirm_overwrite_google === true ? { confirm_overwrite_google: true } : {};
  const env = context.locals.runtime.env;
  try {
    const data = await medusaJson<MedusaHoursPayload>(env, 'store-hours/sync-google', {
      method: 'POST',
      body,
    });
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env, data, today, context.url);
    return json({ ...data, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
