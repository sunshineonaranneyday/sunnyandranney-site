export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireOwner } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/** Owner-only route to pick which Google Business Profile location to sync. */
export const POST: APIRoute = async (context) => {
  const admin = requireOwner(context.locals);
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  const locationName = typeof body?.location_name === 'string' ? body.location_name.trim() : '';
  if (!locationName) return json({ error: 'Choose a Google Business Profile location.' }, 400);
  const env = context.locals.runtime.env;
  try {
    const updated = await medusaJson<MedusaHoursPayload>(env, 'store-hours/google/location', {
      method: 'POST',
      body: { location_name: locationName, staff_id: admin.email },
    });
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env, updated, today, context.url);
    return json({ ...updated, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
