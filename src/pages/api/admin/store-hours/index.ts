export const prerender = false;

import type { APIRoute } from 'astro';
import { json, readJson, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/**
 * Manager-checked proxy to Medusa's /admin/store-hours endpoint.
 * Attaches the sync check from D1 + built website hours on GET and POST,
 * supports `?summary=1` for live sidebar alert badges, and records saves under the manager's email.
 */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  const isSummary = context.url.searchParams.get('summary') === '1';
  try {
    const data = await medusaJson<MedusaHoursPayload>(
      env,
      'store-hours',
      isSummary ? { signal: AbortSignal.timeout(5_000) } : {},
    );
    const today = localDate(new Date().toISOString());
    const sync_check = await loadHoursSyncCheck(env, data, today, context.url);
    if (isSummary) {
      return json({
        summary: sync_check
          ? {
              outOfSyncCount: sync_check.outOfSyncCount,
              failedCount: sync_check.failedCount,
              staleCount: sync_check.staleCount,
              awaitingInitialSave: sync_check.awaitingInitialSave,
            }
          : null,
      });
    }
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
    const sync_check = await loadHoursSyncCheck(env, saved, today, context.url);
    return json({ ...saved, sync_check });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
