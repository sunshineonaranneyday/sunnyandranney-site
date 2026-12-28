export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireRole } from '@/lib/admin-http';
import { MedusaProblem, medusaJson } from '@/lib/medusa-admin';
import { type AdminHoursState, loadHoursSyncCheck, queueWebsiteRebuild } from '@/lib/store-hours/server';
import { localDate } from '@/lib/time-clock/hours.mjs';

type MedusaHoursPayload = AdminHoursState & Record<string, unknown>;

/**
 * Manager-only route to queue a debounced Cloudflare Pages website rebuild via DEPLOY_COORDINATOR
 * when the static public site is behind Google/Admin store hours. Fails closed if Admin hours
 * aren't saved, D1 is unreadable, or Google hasn't matched the full 7-day window yet.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;

  try {
    const data = await medusaJson<MedusaHoursPayload>(env, 'store-hours');
    if (!data.settings?.set) {
      return json({ error: 'Save your store hours first.' }, 409);
    }

    const today = localDate(new Date().toISOString());
    const current = await loadHoursSyncCheck(env, data, today, context.url);
    if (!current || current.loadError) {
      return json({ error: current?.loadError ?? 'Could not verify Google hours right now.' }, 503);
    }

    const googleSrc = current.sources.find((s) => s.id === 'google_email');
    if (!googleSrc || googleSrc.status !== 'synced') {
      return json(
        { error: 'Google has not matched Admin yet. Update Google and click Check Google now first.' },
        409,
      );
    }

    const websiteSrc = current.sources.find((s) => s.id === 'website');
    if (websiteSrc?.status === 'out_of_sync' && !websiteSrc.canRebuild) {
      return json(
        { error: 'Click Check Google now to pull the full upcoming week before rebuilding the website.' },
        409,
      );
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
