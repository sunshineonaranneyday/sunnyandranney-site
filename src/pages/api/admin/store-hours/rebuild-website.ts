export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import {
  type AdminHoursState,
  loadHoursSyncCheck,
  queueWebsiteRebuild,
  validateWebsiteRebuild,
} from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/**
 * Manager-only route to queue a debounced Cloudflare Pages website rebuild via DEPLOY_COORDINATOR
 * when the static public site is behind Google/Admin store hours. Fails closed unless Admin hours
 * are saved, D1 loaded cleanly, and Google matches Admin across the full 7-day window.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;

  try {
    const data = await medusaJson<MedusaHoursPayload>(env, 'store-hours');
    const today = localDate(new Date().toISOString());
    const current = await loadHoursSyncCheck(env, data, today, context.url);
    const guard = validateWebsiteRebuild(data, current);
    if (!guard.ok) {
      return json({ error: guard.error }, guard.status);
    }

    const rebuild = await queueWebsiteRebuild(env);
    if (!rebuild.queued) {
      return json({ error: 'Website rebuild could not be queued right now. Try again in a moment.' }, 503);
    }

    const sync_check = await loadHoursSyncCheck(env, data, today, context.url);
    return json({
      ...data,
      sync_check,
      website_rebuild_queued: true,
      will_deploy_at: rebuild.willDeployAt,
    });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
