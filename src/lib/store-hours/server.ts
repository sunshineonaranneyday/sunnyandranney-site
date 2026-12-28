import { WEBSITE_REBUILD_KEY, loadHoursSyncCheckFromDb, normalizeTimestamp } from './sync-check.mjs';

export const DEFAULT_HOURS_SYNC_URL = 'https://hours-sync.soard.workers.dev';

export type HoursSyncStatus =
  | 'synced'
  | 'out_of_sync'
  | 'pending'
  | 'stale'
  | 'unknown'
  | 'uncompared'
  | 'error';

export interface HoursSyncSource {
  id: 'google_email' | 'website' | 'apple_maps';
  label: string;
  status: HoursSyncStatus;
  summary: string | null;
  checkedAt: string | null;
  lastReadAt: string | null;
  note: string | null;
  diffs: string[];
  canRebuild?: boolean;
  pendingKind?: 'rebuild_queued' | 'waiting_on_google' | null;
  willDeployAt?: string | null;
}

export interface HoursSyncCheck {
  allSynced: boolean;
  awaitingInitialSave: boolean;
  outOfSyncCount: number;
  failedCount: number;
  staleCount: number;
  pendingCount: number;
  loadError: string | null;
  adminSummary: string;
  sources: HoursSyncSource[];
}

export interface AdminHoursState {
  settings: {
    set: boolean;
    set_at?: string | null;
    regular: Array<{ day: number; closed: boolean; open: string; close: string }>;
    holidays: Array<{ date: string; label?: string; closed: boolean; open: string; close: string }>;
  };
  google?: {
    synced?: boolean;
    synced_at?: string | null;
  };
  apple?: {
    synced?: boolean;
    marked_at?: string | null;
  };
}

interface ParsedRow {
  kind: 'missing' | 'corrupt' | 'ok';
  data: unknown;
  updatedAt: string | null;
}

/**
 * Reads the static `/hours.json` baked into the currently deployed Cloudflare Pages build
 * via `env.ASSETS.fetch` (matching `src/lib/sunny-side/week-email.ts`).
 */
export async function readBuiltWebsiteHours(
  env: Partial<Cloudflare.Env> | undefined,
  originUrl?: URL | string,
): Promise<ParsedRow> {
  if (!originUrl) return { kind: 'missing', data: null, updatedAt: null };
  const url = new URL('/hours.json', originUrl);
  let res: Response;
  try {
    res = env?.ASSETS ? await env.ASSETS.fetch(url) : await fetch(url, { signal: AbortSignal.timeout(4000) });
  } catch (err) {
    console.warn('[store-hours] Could not fetch built /hours.json:', err);
    return { kind: 'missing', data: null, updatedAt: null };
  }
  if (res.status === 404) return { kind: 'missing', data: null, updatedAt: null };
  if (!res.ok) {
    console.warn(`[store-hours] /hours.json returned ${res.status}`);
    return { kind: 'corrupt', data: null, updatedAt: null };
  }
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as { builtAt?: string; days?: unknown[]; holidays?: unknown[] };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      console.error('[store-hours] Corrupt JSON shape in built /hours.json');
      return { kind: 'corrupt', data: null, updatedAt: null };
    }
    return {
      kind: 'ok',
      data: parsed,
      updatedAt: normalizeTimestamp(parsed.builtAt ?? null),
    };
  } catch (err) {
    console.error('[store-hours] Invalid JSON in built /hours.json:', err);
    return { kind: 'corrupt', data: null, updatedAt: null };
  }
}

/**
 * Reads D1 (`settings:hours`, `settings:apple-hours`, `settings:hours-rebuild`) and the
 * built static `/hours.json` in parallel, and compares them against saved Admin/Medusa hours.
 */
export async function loadHoursSyncCheck(
  env: Partial<Cloudflare.Env> | undefined,
  adminState: AdminHoursState | null,
  today: string,
  originUrl?: URL | string,
): Promise<HoursSyncCheck | null> {
  if (!adminState?.settings) return null;
  const websiteRowPromise = originUrl ? readBuiltWebsiteHours(env, originUrl) : Promise.resolve(null);
  return loadHoursSyncCheckFromDb(env?.DB, adminState, today, { websiteRowPromise }) as Promise<HoursSyncCheck | null>;
}

/**
 * Pokes the shared `DEPLOY_COORDINATOR` Durable Object to queue a debounced Cloudflare Pages
 * rebuild and records the timestamp in D1 so the Website row shows `Rebuild queued` immediately.
 */
export async function queueWebsiteRebuild(
  env: Partial<Cloudflare.Env> | undefined,
): Promise<{ queued: boolean; willDeployAt: string | null }> {
  if (!env?.DEPLOY_COORDINATOR) {
    console.error('[store-hours] DEPLOY_COORDINATOR binding is missing.');
    return { queued: false, willDeployAt: null };
  }
  try {
    const id = env.DEPLOY_COORDINATOR.idFromName('singleton');
    const stub = env.DEPLOY_COORDINATOR.get(id);
    const headers: Record<string, string> = {};
    if (env.SYNC_SECRET) headers['X-Poke-Secret'] = env.SYNC_SECRET;
    const poke = await stub.fetch(new Request('https://do/poke', { method: 'POST', headers }));
    if (!poke.ok) {
      console.error(`[store-hours] DEPLOY_COORDINATOR poke returned ${poke.status}`);
      return { queued: false, willDeployAt: null };
    }
    const body = (await poke.json().catch(() => ({}))) as { willDeployAt?: string };
    const willDeployAt = typeof body.willDeployAt === 'string' ? body.willDeployAt : null;
    if (env.DB) {
      await env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
        .bind(WEBSITE_REBUILD_KEY, JSON.stringify({ queuedAt: new Date().toISOString(), willDeployAt }))
        .run()
        .catch((err) => console.warn('[store-hours] Could not record settings:hours-rebuild:', err));
    }
    return { queued: true, willDeployAt };
  } catch (err) {
    console.error('[store-hours] Failed to poke DEPLOY_COORDINATOR:', err);
    return { queued: false, willDeployAt: null };
  }
}

/**
 * Triggers a live Google Places read on the `hours-sync` worker (`POST /sync`) via the
 * `HOURS_SYNC` Service Binding (with HTTP URL fallback for local dev) so D1 `settings:hours`
 * refreshes immediately instead of waiting for tomorrow's 9am UTC cron.
 */
export async function triggerLiveGoogleRefresh(
  env: Partial<Cloudflare.Env> | undefined,
): Promise<{ ok: true; rebuildQueued: boolean } | { ok: false; status: number; message: string }> {
  if (!env?.SYNC_SECRET) {
    console.error('[store-hours] SYNC_SECRET is missing; cannot trigger live Google check.');
    return { ok: false, status: 503, message: 'Live Google check is not configured on this server yet.' };
  }
  try {
    const res = env.HOURS_SYNC
      ? await env.HOURS_SYNC.fetch(
          new Request('https://hours-sync/sync', {
            method: 'POST',
            headers: { 'X-Sync-Secret': env.SYNC_SECRET },
          }),
        )
      : await fetch(`${(env.HOURS_SYNC_URL || DEFAULT_HOURS_SYNC_URL).replace(/\/$/, '')}/sync`, {
          method: 'POST',
          headers: { 'X-Sync-Secret': env.SYNC_SECRET },
          signal: AbortSignal.timeout(15000),
        });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[store-hours] hours-sync POST /sync returned ${res.status}: ${detail.slice(0, 200)}`);
      return { ok: false, status: 502, message: 'Could not read Google right now. Try again in a moment.' };
    }
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; rebuildQueued?: boolean };
    if (body.ok === false) {
      console.error('[store-hours] hours-sync POST /sync returned ok:false');
      return { ok: false, status: 502, message: 'Could not read Google right now. Try again in a moment.' };
    }
    return { ok: true, rebuildQueued: Boolean(body.rebuildQueued) };
  } catch (err) {
    console.error('[store-hours] Live Google check request failed:', err);
    return { ok: false, status: 502, message: 'Could not reach Google right now. Try again in a moment.' };
  }
}
