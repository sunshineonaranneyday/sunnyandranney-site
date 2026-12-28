export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import {
  type AdminHoursState,
  loadHoursSyncCheck,
  queueWebsiteRebuild,
  triggerLiveGoogleRefresh,
} from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/**
 * Manager-only live Google check: triggers the hours-sync worker (`POST /sync`) to read
 * Google Places right now into D1, reloads the sync comparison, and queues a website rebuild
 * automatically if Google now matches Admin while the deployed static website is still behind.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;

  const refreshed = await triggerLiveGoogleRefresh(env);
  if (!refreshed.ok) {
    return json({ error: refreshed.message }, refreshed.status);
  }

  try {
    const data = await medusaJson<MedusaHoursPayload>(env, 'store-hours');
    const today = localDate(new Date().toISOString());
    let sync_check = await loadHoursSyncCheck(env, data, today, context.url);
    let website_rebuild_queued = refreshed.rebuildQueued;

    const googleSrc = sync_check?.sources.find((s) => s.id === 'google_email');
    const websiteSrc = sync_check?.sources.find((s) => s.id === 'website');
    if (!website_rebuild_queued && googleSrc?.status === 'synced' && websiteSrc?.status === 'out_of_sync' && websiteSrc.canRebuild) {
      const queued = await queueWebsiteRebuild(env);
      if (queued.queued) {
        website_rebuild_queued = true;
        sync_check = await loadHoursSyncCheck(env, data, today, context.url);
      }
    }

    return json({ ...data, sync_check, google_refreshed: true, website_rebuild_queued });
  } catch (err) {
    if (err instanceof MedusaProblem) return json({ error: err.message }, err.status);
    throw err;
  }
};
