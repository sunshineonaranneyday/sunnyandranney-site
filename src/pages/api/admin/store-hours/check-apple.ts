export const prerender = false;

import type { APIRoute } from 'astro';
import { json, requireRole } from '@/lib/admin-http';
import {
  readAppleLastCheckedAt,
  readAppleWorkflowRunStatus,
  triggerLiveAppleRefresh,
} from '@/lib/store-hours/server';
import { isAppleCheckFresher } from '@/lib/store-hours/helpers.mjs';

/**
 * Light polling endpoint for a live Apple Maps check: reads only `settings:apple-hours` from D1
 * (no Medusa call or `/hours.json` read) and checks whether the dispatched GitHub Action failed
 * before writing to D1.
 */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;

  const checked_at = await readAppleLastCheckedAt(env);
  const since = context.url.searchParams.get('since');
  const baseline = context.url.searchParams.get('baseline');
  const fresher = isAppleCheckFresher(checked_at, baseline);
  const run_status = !fresher && since ? await readAppleWorkflowRunStatus(env, since) : 'unknown';

  return json({ checked_at, run_status });
};

/**
 * Manager-only live Apple Maps check: dispatches the `apple-hours.yml` GitHub Action
 * so it reads maps.apple.com right now and posts the fresh snapshot to `hours-sync` into D1.
 */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;

  const previous_checked_at = await readAppleLastCheckedAt(env);
  const triggered = await triggerLiveAppleRefresh(env);
  if (!triggered.ok) {
    return json({ error: triggered.message }, triggered.status);
  }

  return json({
    ok: true,
    previous_checked_at,
    started_at: new Date().toISOString(),
  });
};
