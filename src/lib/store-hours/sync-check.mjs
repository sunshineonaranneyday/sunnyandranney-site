/**
 * Compares Admin/POS store hours against every place customers see them:
 *  - Google & weekly email (D1 `settings:hours`, read each morning from Google Places
 *    and refreshable on demand via `POST /api/admin/store-hours/check-google/`)
 *  - Website (`sunnyandranney.com`, baked into `/hours.json` at Cloudflare Pages build time
 *    from the exact same `getHoursStatic()` helper used by Visit, Footer, and Home)
 *  - Apple Maps (D1 `settings:apple-hours`, read each morning from maps.apple.com)
 *
 * Pure JS (no Node or browser APIs) so both the server and unit tests run it directly.
 */

import { addDays, compareHours, dateText, googleRanges, localDate, rangesText } from '../apple-hours.mjs';
import { STALE_AFTER_MS } from '../apple-hours-run.mjs';
import { weekLines } from '../store-hours.mjs';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK_MON_FIRST = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const LOAD_ERROR_MESSAGE = 'Could not read the last check. Reload the page to try again.';
export const WEBSITE_REBUILD_KEY = 'settings:hours-rebuild';
export const DEFAULT_HOURS_SYNC_URL = 'https://hours-sync.soard.workers.dev';
export const DEFAULT_GITHUB_REPO = 'sunshineonaranneyday/sunnyandranney-site';
export const APPLE_HOURS_WORKFLOW = 'apple-hours.yml';
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** Debounced Pages deploy takes 15-30m plus ~2m build; after 60m an un-deployed rebuild is no longer pending. */
export const REBUILD_PENDING_WINDOW_MS = 60 * 60 * 1000;
/** Google Business Profile edits routinely take 1-30m to appear in Google Places API reads. */
export const GOOGLE_PROPAGATION_WINDOW_MS = 30 * 60 * 1000;

/**
 * Normalizes SQLite `YYYY-MM-DD HH:MM:SS` (UTC) or ISO timestamps into valid ISO strings.
 * @param {string | null | undefined} raw
 * @returns {string | null}
 */
export function normalizeTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** @param {string | null | undefined} raw */
function parseMs(raw) {
  const iso = normalizeTimestamp(raw);
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Converts Medusa Admin regular/holiday arrays into the `{ days, holidays }` shape
 * used by `store-hours.mjs` and `apple-hours.mjs`.
 * @param {{
 *   regular: Array<{ day: number, closed: boolean, open: string, close: string }>,
 *   holidays: Array<{ date: string, label?: string, closed: boolean, open: string, close: string }>,
 * }} admin
 */
export function adminToPlaceHours(admin) {
  const byDay = new Map((admin?.regular ?? []).map((d) => [d.day, d]));
  const ordered = [1, 2, 3, 4, 5, 6, 0];
  const days = ordered.map((dayNum) => {
    const found = byDay.get(dayNum);
    return {
      day: DAY_NAMES[dayNum],
      open: found && !found.closed ? found.open : '00:00',
      close: found && !found.closed ? found.close : '00:00',
      closed: !found || Boolean(found.closed),
    };
  });
  const holidays = (admin?.holidays ?? []).map((h) => ({
    date: h.date,
    label: h.label ?? '',
    open: h.closed ? '00:00' : h.open,
    close: h.closed ? '00:00' : h.close,
    closed: Boolean(h.closed),
  }));
  return { days, holidays };
}

/**
 * Converts a `{ days, holidays }` Google/website snapshot into the `AppleHours` shape
 * so Google, website, and Apple all go through `compareHours` from `apple-hours.mjs`.
 * @param {{ days: any[], holidays?: any[] }} placeHours
 */
function placeHoursToActual(placeHours) {
  const week = Object.fromEntries(
    WEEK_MON_FIRST.map((day) => [day, googleRanges(placeHours.days.find((x) => x.day === day))]),
  );
  const specials = (placeHours.holidays ?? [])
    .filter((h) => h && typeof h.date === 'string')
    .map((h) => ({ date: h.date, hours: googleRanges(h) }));
  return { name: '', week, specials, closure: null, noHours: false };
}

/**
 * Formats Apple's regular week into the same compact line summary as `weekLines`, or null if missing.
 * @param {any} apple
 * @returns {string | null}
 */
function appleWeekSummary(apple) {
  if (!apple || apple.noHours || !apple.week) return null;
  const days = WEEK_MON_FIRST.map((day) => {
    const ranges = apple.week[day];
    if (!Array.isArray(ranges) || ranges.length === 0) {
      return { day, closed: true, open: '00:00', close: '00:00' };
    }
    const [from, to] = ranges[0];
    const hhmm = (s) => {
      const clamped = Math.min(86340, Math.max(0, s));
      const h = Math.floor(clamped / 3600);
      const m = Math.floor((clamped % 3600) / 60);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    };
    return { day, closed: false, open: hhmm(from), close: hhmm(to >= 86400 ? 86340 : to) };
  });
  return weekLines(days).join(' · ');
}

/**
 * One shared formatter for `compareHours` fixes across Google, Website, and Apple.
 * @param {import('../apple-hours.mjs').Fix[]} fixes
 * @param {string} sourceName
 * @returns {string[]}
 */
export function formatSyncDiffs(fixes, sourceName) {
  return fixes.map((f) => {
    if (f.kind === 'closure') {
      return f.closure === 'permanent'
        ? `${sourceName} says the store is permanently closed.`
        : `${sourceName} says the store is temporarily closed.`;
    }
    if (f.kind === 'noHours') {
      return `${sourceName} shows no store hours.`;
    }
    const when = f.kind === 'day' ? f.day : dateText(f.date);
    return `${when}: shows ${rangesText(f.apple)} (Admin has ${rangesText(f.google)})`;
  });
}

/**
 * Parses a D1 settings row into an explicit `missing | corrupt | ok` envelope
 * so corrupt JSON is reported as an error rather than "Not checked yet".
 * @param {{ value?: string | null, updated_at?: string | null } | undefined | null} row
 */
export function parseSyncRow(row) {
  if (!row) return { kind: 'missing', data: null, updatedAt: null };
  const updatedAt = normalizeTimestamp(row.updated_at);
  if (typeof row.value !== 'string' || !row.value.trim()) {
    return { kind: 'corrupt', data: null, updatedAt };
  }
  try {
    const parsed = JSON.parse(row.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { kind: 'corrupt', data: null, updatedAt };
    }
    return { kind: 'ok', data: parsed, updatedAt };
  } catch {
    return { kind: 'corrupt', data: null, updatedAt };
  }
}

/**
 * Builds the Google & weekly email row from its parsed D1 snapshot.
 */
function buildGoogleSource(adminHours, adminState, googleRow, today, nowMs) {
  const base = {
    id: 'google_email',
    label: 'Google & weekly email',
    summary: null,
    checkedAt: googleRow.updatedAt,
    lastReadAt: null,
    note: null,
    diffs: [],
    canRebuild: false,
    pendingKind: null,
    willDeployAt: null,
  };

  if (googleRow.kind === 'corrupt') {
    return { ...base, status: 'error', note: 'Could not read the saved Google hours check.' };
  }

  // Dedicated Google push timestamp (falls back to set_at only when synced_at is missing)
  // so an unrelated save (like apple_url) cannot mask a real Google mismatch as pending.
  const googlePushMs = adminState.google?.synced
    ? parseMs(adminState.google.synced_at) ?? parseMs(adminState.settings.set_at)
    : null;

  const googleHours = googleRow.kind === 'ok' ? googleRow.data : null;
  if (!googleHours || !Array.isArray(googleHours.days) || googleHours.days.length === 0) {
    if (googleRow.kind === 'ok') {
      return { ...base, status: 'error', note: 'Could not read the saved Google hours check.' };
    }
    if (adminState.settings.set && googlePushMs !== null) {
      return {
        ...base,
        status: 'pending',
        note: 'Sent to Google. Click Check Google now or wait for the morning check.',
      };
    }
    return { ...base, status: 'unknown', note: 'Google hours have not been read yet.' };
  }

  const summary = weekLines(googleHours.days).join(' · ');
  if (!adminState.settings.set) {
    return { ...base, status: 'uncompared', summary };
  }

  const snapshotMs = parseMs(googleRow.updatedAt);
  if (snapshotMs !== null && nowMs - snapshotMs >= STALE_AFTER_MS) {
    return {
      ...base,
      status: 'stale',
      summary,
      note: 'This morning check has not run for over 3 days.',
    };
  }

  const windowEnd = snapshotMs !== null ? addDays(localDate(snapshotMs), 6) : undefined;
  const compared = compareHours(adminHours, placeHoursToActual(googleHours), { today, windowEnd });
  if (compared.matches) {
    return { ...base, status: 'synced', summary };
  }

  // Base propagation grace on when Google was read (snapshotMs), not nowMs, so a reading taken
  // 2 minutes after pushing cannot flip to a false Out of sync 30 minutes later with no new check.
  const readingInGrace =
    googlePushMs !== null &&
    snapshotMs !== null &&
    snapshotMs >= googlePushMs &&
    snapshotMs - googlePushMs < GOOGLE_PROPAGATION_WINDOW_MS;
  if (googlePushMs !== null && (snapshotMs === null || googlePushMs > snapshotMs || readingInGrace)) {
    const windowElapsed = nowMs - googlePushMs >= GOOGLE_PROPAGATION_WINDOW_MS;
    const note = windowElapsed
      ? 'Sent to Google over 30 minutes ago. Click Check Google now to confirm.'
      : snapshotMs !== null && snapshotMs >= googlePushMs
        ? 'Sent to Google. Google Maps can take up to 30 minutes to show updates.'
        : 'Sent to Google. Click Check Google now in a few minutes, or wait for the morning check.';
    return {
      ...base,
      status: 'pending',
      summary,
      note,
    };
  }

  return {
    ...base,
    status: 'out_of_sync',
    summary,
    diffs: formatSyncDiffs(compared.fixes, 'Google'),
  };
}

/**
 * Builds the public Website (`sunnyandranney.com`) row from the static `/hours.json` baked
 * into the currently deployed Cloudflare Pages build.
 * Compares against the FULL `{ today }` 7-day holiday window (never capped at `builtAt + 6`)
 * so an older static build missing today's or an upcoming holiday is always flagged.
 */
function buildWebsiteSource(
  adminHours,
  adminState,
  websiteRow,
  rebuildRow,
  googleSource,
  googleMatchesFullWeek,
  today,
  nowMs,
) {
  const rawBuiltAt = websiteRow?.kind === 'ok' ? websiteRow.data?.builtAt ?? websiteRow.updatedAt : websiteRow?.updatedAt;
  const builtAt = normalizeTimestamp(rawBuiltAt);
  const base = {
    id: 'website',
    label: 'Website (sunnyandranney.com)',
    summary: null,
    checkedAt: builtAt,
    lastReadAt: null,
    note: null,
    diffs: [],
    canRebuild: false,
    pendingKind: null,
    willDeployAt: null,
  };

  if (!websiteRow || websiteRow.kind === 'missing') {
    return { ...base, status: 'unknown', note: 'Website hours snapshot is not available in this build yet.' };
  }

  if (websiteRow.kind === 'corrupt') {
    return { ...base, status: 'error', note: 'Could not read the hours published on the website.' };
  }

  const siteHours = websiteRow.data;
  if (!siteHours || !Array.isArray(siteHours.days) || siteHours.days.length === 0) {
    return { ...base, status: 'error', note: 'Could not read the hours published on the website.' };
  }

  const summary = weekLines(siteHours.days).join(' · ');
  if (!adminState.settings.set) {
    return { ...base, status: 'uncompared', summary };
  }

  const builtMs = parseMs(builtAt);
  const compared = compareHours(adminHours, placeHoursToActual(siteHours), { today });
  if (compared.matches) {
    return { ...base, status: 'synced', summary };
  }

  const queuedMs =
    rebuildRow?.kind === 'ok'
      ? parseMs(rebuildRow.data?.queuedAt ?? rebuildRow.updatedAt)
      : null;
  if (
    queuedMs !== null &&
    nowMs - queuedMs < REBUILD_PENDING_WINDOW_MS &&
    (builtMs === null || queuedMs > builtMs)
  ) {
    const willDeployAt = normalizeTimestamp(rebuildRow.data?.willDeployAt ?? null);
    return {
      ...base,
      status: 'pending',
      pendingKind: 'rebuild_queued',
      willDeployAt,
      summary,
      note: 'Website rebuild queued. Public pages update in about 15 to 30 minutes.',
    };
  }

  if (googleSource.status === 'pending') {
    return {
      ...base,
      status: 'pending',
      pendingKind: 'waiting_on_google',
      summary,
      note: 'To update the website today, click Check Google now once Google reflects the change. Otherwise it updates after the morning check.',
    };
  }

  const note = googleMatchesFullWeek
    ? null
    : googleSource.status === 'synced'
      ? 'Click Check Google now to pull the full upcoming week before rebuilding the website.'
      : 'The website pulls from Google on rebuild. Update Google and check it first, then rebuild.';

  return {
    ...base,
    status: 'out_of_sync',
    summary,
    diffs: formatSyncDiffs(compared.fixes, 'Website'),
    canRebuild: googleMatchesFullWeek,
    note,
  };
}

/**
 * Returns the canonical check timestamp for a parsed `settings:apple-hours` D1 row.
 * Shared by `buildAppleSource` and `readAppleLastCheckedAtFromDb` so the UI and polling
 * baseline can never drift.
 * @param {{ kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null } | null | undefined} appleRow
 * @returns {string | null}
 */
export function appleCheckedAt(appleRow) {
  if (!appleRow || appleRow.kind !== 'ok') return appleRow?.updatedAt ?? null;
  const appleState = appleRow.data;
  if (appleState?.ok === false) {
    return normalizeTimestamp(appleState.checkedAt) ?? appleRow.updatedAt;
  }
  return normalizeTimestamp(appleState?.readAt) ?? normalizeTimestamp(appleState?.checkedAt) ?? appleRow.updatedAt;
}

/**
 * Builds the Apple Maps row from its parsed D1 snapshot.
 */
function buildAppleSource(adminHours, adminState, appleRow, today, nowMs) {
  const base = {
    id: 'apple_maps',
    label: 'Apple Maps',
    summary: null,
    checkedAt: appleRow.updatedAt,
    lastReadAt: null,
    note: null,
    diffs: [],
    canRebuild: false,
    pendingKind: null,
    willDeployAt: null,
  };

  if (appleRow.kind === 'corrupt') {
    return { ...base, status: 'error', note: 'Could not read the saved Apple Maps check.' };
  }

  const appleMarkedMs = adminState.apple?.synced
    ? parseMs(adminState.apple.marked_at) ?? parseMs(adminState.settings.set_at)
    : null;

  if (appleRow.kind === 'missing') {
    if (adminState.settings.set && appleMarkedMs !== null) {
      return {
        ...base,
        status: 'pending',
        note: 'Marked updated in Apple Business. Click Check Apple now or wait for the morning check.',
      };
    }
    return { ...base, status: 'unknown', note: 'Apple Maps has not been checked yet.' };
  }

  const appleState = appleRow.data;
  const summary = appleWeekSummary(appleState.apple);
  const checkedAt = appleCheckedAt(appleRow);

  if (appleState.ok === false) {
    const readAt = normalizeTimestamp(appleState.readAt);
    return {
      ...base,
      status: 'error',
      summary,
      checkedAt,
      lastReadAt: readAt && readAt !== checkedAt ? readAt : null,
      note: 'We could not read Apple Maps on the last check. Click Check Apple now to try again.',
    };
  }

  if (!appleState.apple || typeof appleState.apple !== 'object') {
    return { ...base, status: 'error', note: 'Could not read the saved Apple Maps check.' };
  }

  if (!adminState.settings.set) {
    return { ...base, status: 'uncompared', summary, checkedAt };
  }

  const checkedMs = parseMs(checkedAt);
  if (checkedMs !== null && nowMs - checkedMs >= STALE_AFTER_MS) {
    return {
      ...base,
      status: 'stale',
      summary,
      checkedAt,
      note: 'This morning check has not run for over 3 days.',
    };
  }

  const compared = compareHours(adminHours, appleState.apple, { today });
  if (compared.matches) {
    return { ...base, status: 'synced', summary, checkedAt };
  }

  if (appleMarkedMs !== null && (checkedMs === null || appleMarkedMs > checkedMs)) {
    return {
      ...base,
      status: 'pending',
      summary,
      checkedAt,
      note: 'Marked updated in Apple Business. Click Check Apple now or wait for the morning check.',
    };
  }

  return {
    ...base,
    status: 'out_of_sync',
    summary,
    checkedAt,
    diffs: formatSyncDiffs(compared.fixes, 'Apple Maps'),
  };
}

/**
 * Builds the complete sync check payload returned by the Store Hours page and API.
 * @param {{
 *   settings: { set: boolean, set_at?: string | null, regular: any[], holidays: any[] },
 *   google?: { synced?: boolean, synced_at?: string | null },
 *   apple?: { synced?: boolean, marked_at?: string | null },
 * }} adminState
 * @param {{ kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null }} googleRow
 * @param {{ kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null }} appleRow
 * @param {string} today YYYY-MM-DD
 * @param {{
 *   now?: number,
 *   websiteRow?: { kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null } | null,
 *   rebuildRow?: { kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null } | null,
 * }} [options]
 */
export function buildHoursSyncCheck(
  adminState,
  googleRow,
  appleRow,
  today,
  { now = Date.now(), websiteRow = null, rebuildRow = null } = {},
) {
  const adminHours = adminToPlaceHours(adminState.settings);
  const adminSummary = weekLines(adminHours.days).join(' · ');
  const googleSource = buildGoogleSource(adminHours, adminState, googleRow, today, now);
  const googleHours = googleRow?.kind === 'ok' ? googleRow.data : null;
  const googleMatchesFullWeek =
    adminState.settings.set &&
    googleSource.status === 'synced' &&
    Boolean(googleHours && Array.isArray(googleHours.days) && googleHours.days.length > 0) &&
    compareHours(adminHours, placeHoursToActual(googleHours), { today }).matches;

  const sources = [googleSource];
  if (websiteRow) {
    sources.push(
      buildWebsiteSource(adminHours, adminState, websiteRow, rebuildRow, googleSource, googleMatchesFullWeek, today, now),
    );
  }
  sources.push(buildAppleSource(adminHours, adminState, appleRow, today, now));

  const awaitingInitialSave = !adminState.settings.set;
  const outOfSyncCount = sources.filter((s) => s.status === 'out_of_sync').length;
  const failedCount = sources.filter((s) => s.status === 'error').length;
  const staleCount = sources.filter((s) => s.status === 'stale').length;
  const pendingCount = sources.filter((s) => s.status === 'pending').length;
  const allSynced = !awaitingInitialSave && sources.every((s) => s.status === 'synced');

  return {
    allSynced,
    awaitingInitialSave,
    googleMatchesFullWeek,
    outOfSyncCount,
    failedCount,
    staleCount,
    pendingCount,
    loadError: null,
    adminSummary,
    sources,
  };
}

/**
 * Validates whether a manual website rebuild may be queued. Fails closed unless Admin hours
 * are saved, D1 loaded cleanly, and Google matches Admin across the full 7-day window.
 * @param {{ settings?: { set?: boolean } } | null | undefined} adminData
 * @param {any} syncCheck
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
export function validateWebsiteRebuild(adminData, syncCheck) {
  if (!adminData?.settings?.set) {
    return { ok: false, status: 409, error: 'Save your store hours first.' };
  }
  if (!syncCheck || syncCheck.loadError) {
    return { ok: false, status: 503, error: syncCheck?.loadError ?? 'Could not verify Google hours right now.' };
  }
  const googleSrc = (syncCheck.sources ?? []).find((s) => s.id === 'google_email');
  if (!googleSrc || googleSrc.status !== 'synced') {
    return {
      ok: false,
      status: 409,
      error: 'Google has not matched Admin yet. Update Google and click Check Google now first.',
    };
  }
  if (!syncCheck.googleMatchesFullWeek) {
    return {
      ok: false,
      status: 409,
      error: 'Click Check Google now to pull the full upcoming week before rebuilding the website.',
    };
  }
  return { ok: true };
}

/**
 * Reads `/hours.json` from the deployed Cloudflare Pages build (`env.ASSETS.fetch` or HTTP fallback).
 * Returns `'missing'` ONLY for a real 404; fetch failures, non-OK responses, body read errors,
 * and corrupt JSON all return `'corrupt'` so only the Website row shows `Check failed`. Never rejects.
 * @param {any} env
 * @param {URL | string | undefined} originUrl
 * @param {{ fetchImpl?: typeof fetch, log?: { error: (...a: any[]) => void, warn: (...a: any[]) => void } }} [options]
 */
export async function readBuiltWebsiteHoursImpl(env, originUrl, { fetchImpl = fetch, log = console } = {}) {
  if (!originUrl) return { kind: 'missing', data: null, updatedAt: null };
  const url = new URL('/hours.json', originUrl);
  let res;
  try {
    res = env?.ASSETS ? await env.ASSETS.fetch(url) : await fetchImpl(url, { signal: AbortSignal.timeout(4000) });
  } catch (err) {
    log.error('[store-hours] Failed to fetch built /hours.json:', err);
    return { kind: 'corrupt', data: null, updatedAt: null };
  }
  if (res.status === 404) return { kind: 'missing', data: null, updatedAt: null };
  if (!res.ok) {
    log.error(`[store-hours] Built /hours.json returned ${res.status}`);
    return { kind: 'corrupt', data: null, updatedAt: null };
  }
  let text;
  try {
    text = await res.text();
  } catch (err) {
    log.error('[store-hours] Failed to read body of built /hours.json:', err);
    return { kind: 'corrupt', data: null, updatedAt: null };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      log.error('[store-hours] Corrupt JSON shape in built /hours.json');
      return { kind: 'corrupt', data: null, updatedAt: null };
    }
    return {
      kind: 'ok',
      data: parsed,
      updatedAt: normalizeTimestamp(parsed.builtAt ?? null),
    };
  } catch (err) {
    log.error('[store-hours] Invalid JSON in built /hours.json:', err);
    return { kind: 'corrupt', data: null, updatedAt: null };
  }
}

/**
 * Triggers a live Google Places read on `hours-sync` (`POST /sync`) using one shared
 * timeout-bounded request init for both the `HOURS_SYNC` Service Binding and URL fallback.
 * @param {any} env
 * @param {{ fetchImpl?: typeof fetch, log?: { error: (...a: any[]) => void } }} [options]
 */
export async function triggerLiveGoogleRefreshImpl(env, { fetchImpl = fetch, log = console } = {}) {
  if (!env?.SYNC_SECRET) {
    log.error('[store-hours] SYNC_SECRET is missing; cannot trigger live Google check.');
    return { ok: false, status: 503, message: 'Live Google check is not configured on this server yet.' };
  }
  const reqInit = {
    method: 'POST',
    headers: { 'X-Sync-Secret': env.SYNC_SECRET },
    signal: AbortSignal.timeout(15_000),
  };
  try {
    const res = env.HOURS_SYNC
      ? await env.HOURS_SYNC.fetch(new Request('https://hours-sync/sync', reqInit))
      : await fetchImpl(`${(env.HOURS_SYNC_URL || DEFAULT_HOURS_SYNC_URL).replace(/\/$/, '')}/sync`, reqInit);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      log.error(`[store-hours] hours-sync POST /sync returned ${res.status}: ${detail.slice(0, 200)}`);
      return { ok: false, status: 502, message: 'Could not read Google right now. Try again in a moment.' };
    }
    const body = await res.json().catch(() => ({}));
    if (body.ok === false) {
      log.error('[store-hours] hours-sync POST /sync returned ok:false');
      return { ok: false, status: 502, message: 'Could not read Google right now. Try again in a moment.' };
    }
    return { ok: true, rebuildQueued: Boolean(body.rebuildQueued) };
  } catch (err) {
    log.error('[store-hours] Live Google check request failed:', err);
    return { ok: false, status: 502, message: 'Could not reach Google right now. Try again in a moment.' };
  }
}

/**
 * Triggers the `apple-hours.yml` GitHub Action via `workflow_dispatch` so Apple Maps is read
 * right now (maps.apple.com returns 403 to Cloudflare Workers directly, so the Action fetches
 * Apple Maps and posts it to `hours-sync` `POST /apple`, updating D1 `settings:apple-hours`).
 * @param {any} env
 * @param {{ fetchImpl?: typeof fetch, log?: { error: (...a: any[]) => void } }} [options]
 */
export async function triggerLiveAppleRefreshImpl(env, { fetchImpl = fetch, log = console } = {}) {
  const token = typeof env?.GITHUB_TOKEN === 'string' ? env.GITHUB_TOKEN.trim() : '';
  if (!token) {
    log.error('[store-hours] GITHUB_TOKEN is missing; cannot trigger live Apple check.');
    return { ok: false, status: 503, message: 'Live Apple check is not configured on this server yet.' };
  }
  const rawRepo = typeof env?.GITHUB_REPO === 'string' && env.GITHUB_REPO.trim() ? env.GITHUB_REPO.trim() : DEFAULT_GITHUB_REPO;
  if (!GITHUB_REPO_RE.test(rawRepo)) {
    log.error(`[store-hours] Invalid GITHUB_REPO value: ${rawRepo}`);
    return { ok: false, status: 503, message: 'Live Apple check is not configured properly on this server.' };
  }
  try {
    const res = await fetchImpl(
      `https://api.github.com/repos/${rawRepo}/actions/workflows/${APPLE_HOURS_WORKFLOW}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'sunnyandranney-admin',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({ ref: 'main' }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (res.status === 204 || res.ok) {
      return { ok: true };
    }
    const detail = await res.text().catch(() => '');
    log.error(`[store-hours] GitHub workflow_dispatch returned ${res.status}: ${detail.slice(0, 200)}`);
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: 502,
        message: 'Could not start the Apple check. Ask Peter Ranney to check the setup.',
      };
    }
    return { ok: false, status: 502, message: 'Could not start the Apple check right now. Try again in a moment.' };
  } catch (err) {
    log.error('[store-hours] Live Apple check dispatch failed:', err);
    return { ok: false, status: 502, message: 'Could not start the Apple check right now. Try again in a moment.' };
  }
}

/**
 * Checks whether a recently dispatched `apple-hours.yml` run failed before posting to D1.
 * Fails open (`'unknown'`) on any network/auth error so D1 polling stays authoritative.
 * @param {any} env
 * @param {string | null | undefined} sinceIso
 * @param {{ fetchImpl?: typeof fetch, log?: { warn: (...a: any[]) => void } }} [options]
 * @returns {Promise<'running' | 'completed' | 'failed' | 'unknown'>}
 */
export async function readAppleWorkflowRunStatusImpl(env, sinceIso, { fetchImpl = fetch, log = console } = {}) {
  const token = typeof env?.GITHUB_TOKEN === 'string' ? env.GITHUB_TOKEN.trim() : '';
  const sinceMs = parseMs(sinceIso);
  if (!token || sinceMs === null) return 'unknown';
  const rawRepo = typeof env?.GITHUB_REPO === 'string' && env.GITHUB_REPO.trim() ? env.GITHUB_REPO.trim() : DEFAULT_GITHUB_REPO;
  if (!GITHUB_REPO_RE.test(rawRepo)) return 'unknown';
  try {
    const res = await fetchImpl(
      `https://api.github.com/repos/${rawRepo}/actions/workflows/${APPLE_HOURS_WORKFLOW}/runs?event=workflow_dispatch&per_page=5`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'sunnyandranney-admin',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) return 'unknown';
    const body = await res.json().catch(() => null);
    const runs = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
    // Allow 15s clock skew between Cloudflare edge and GitHub's created_at timestamp
    const match = runs.find((run) => {
      const createdMs = parseMs(run?.created_at);
      return createdMs !== null && createdMs >= sinceMs - 15_000;
    });
    if (!match) return 'running';
    if (match.status !== 'completed') return 'running';
    return match.conclusion === 'success' ? 'completed' : 'failed';
  } catch (err) {
    log.warn('[store-hours] Could not read Apple workflow run status:', err);
    return 'unknown';
  }
}

/**
 * Reads the current `settings:apple-hours` check timestamp from D1 so the client can detect
 * when a newly dispatched Apple Maps run finishes writing a fresher snapshot.
 * @param {any} db
 * @returns {Promise<string | null>}
 */
export async function readAppleLastCheckedAtFromDb(db) {
  if (!db) return null;
  try {
    const row = await db
      .prepare("SELECT value, updated_at FROM settings WHERE key = 'settings:apple-hours'")
      .first();
    return appleCheckedAt(parseSyncRow(row));
  } catch {
    return null;
  }
}

/**
 * Loads `settings:hours`, `settings:apple-hours`, and `settings:hours-rebuild` from D1 in one query,
 * logs any D1/parse/check errors on the server, and returns an explicit failure
 * object instead of silently hiding the card when D1 is unavailable.
 * @param {any} db
 * @param {any} adminState
 * @param {string} today
 * @param {{
 *   now?: number,
 *   log?: { error: (...a: any[]) => void, warn: (...a: any[]) => void },
 *   websiteRow?: { kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null } | null,
 *   websiteRowPromise?: Promise<{ kind: 'missing' | 'corrupt' | 'ok', data: any, updatedAt: string | null } | null> | null,
 * }} [options]
 */
export async function loadHoursSyncCheckFromDb(
  db,
  adminState,
  today,
  { now = Date.now(), log = console, websiteRow = null, websiteRowPromise = null } = {},
) {
  if (!adminState?.settings) return null;
  const adminSummary = weekLines(adminToPlaceHours(adminState.settings).days).join(' · ');
  const failedResult = {
    allSynced: false,
    awaitingInitialSave: !adminState.settings.set,
    googleMatchesFullWeek: false,
    outOfSyncCount: 0,
    failedCount: 1,
    staleCount: 0,
    pendingCount: 0,
    loadError: LOAD_ERROR_MESSAGE,
    adminSummary,
    sources: [],
  };

  if (!db) {
    log.error('[store-hours] D1 binding is missing; cannot read hours sync check.');
    return failedResult;
  }

  try {
    const [res, resolvedWebsiteRow] = await Promise.all([
      db
        .prepare(
          "SELECT key, value, updated_at FROM settings WHERE key IN ('settings:hours', 'settings:apple-hours', 'settings:hours-rebuild')",
        )
        .all(),
      websiteRowPromise ?? Promise.resolve(websiteRow),
    ]);
    const rows = new Map((res.results ?? []).map((r) => [r.key, r]));
    const googleRow = parseSyncRow(rows.get('settings:hours'));
    const appleRow = parseSyncRow(rows.get('settings:apple-hours'));
    const rebuildRow = parseSyncRow(rows.get(WEBSITE_REBUILD_KEY));

    if (googleRow.kind === 'corrupt') {
      log.error('[store-hours] Corrupt JSON in D1 settings:hours');
    }
    if (appleRow.kind === 'corrupt') {
      log.error('[store-hours] Corrupt JSON in D1 settings:apple-hours');
    }
    if (rebuildRow.kind === 'corrupt') {
      log.error('[store-hours] Corrupt JSON in D1 settings:hours-rebuild');
    }
    if (appleRow.kind === 'ok' && appleRow.data?.ok === false && appleRow.data?.error) {
      log.warn('[store-hours] Apple Maps morning check error:', appleRow.data.error);
    }

    return buildHoursSyncCheck(adminState, googleRow, appleRow, today, {
      now,
      websiteRow: resolvedWebsiteRow,
      rebuildRow,
    });
  } catch (err) {
    log.error('[store-hours] Failed to read hours sync check from D1:', err);
    return failedResult;
  }
}
