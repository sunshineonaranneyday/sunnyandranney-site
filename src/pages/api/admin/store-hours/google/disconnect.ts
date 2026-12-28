export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireOwner } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/** Owner-only route to disconnect the stored Google Business Profile OAuth connection. */
export const POST: APIRoute = async (context) => {
  const admin = requireOwner(context.locals);
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  try {
    const updated = await medusaJson<MedusaHoursPayload>(env, 'store-hours/google/disconnect', {
      method: 'POST',
      body: { staff_id: admin.email },
    });
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env, updated, today, context.url);
    return json({ ...updated, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
