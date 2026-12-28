/**
 * Compares Admin/POS store hours against the last morning checks stored in D1:
 *  - Google & weekly email (D1 `settings:hours`, read each morning from Google Places;
 *    powers the weekly email, StaciChat, and Schedule. Static website pages read at build time.)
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

/** @param {...(string | null | undefined)} values */
function maxValidMs(...values) {
  let best = null;
  for (const v of values) {
    const ms = parseMs(v);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best;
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
 * Converts a `{ days, holidays }` Google Places snapshot into the `AppleHours` shape
 * so both Google and Apple go through `compareHours` from `apple-hours.mjs`.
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
 * One shared formatter for `compareHours` fixes across both Google and Apple.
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
  };

  if (googleRow.kind === 'corrupt') {
    return { ...base, status: 'error', note: 'Could not read the saved Google hours check.' };
  }

  const googlePushMs = adminState.google?.synced
    ? maxValidMs(adminState.google.synced_at, adminState.settings.set_at)
    : null;

  const googleHours = googleRow.kind === 'ok' ? googleRow.data : null;
  if (!googleHours || !Array.isArray(googleHours.days) || googleHours.days.length === 0) {
    if (googleRow.kind === 'ok') {
      return { ...base, status: 'error', note: 'Could not read the saved Google hours check.' };
    }
    if (adminState.settings.set && googlePushMs !== null) {
      return { ...base, status: 'pending', note: 'Sent to Google. Next check tomorrow morning.' };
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

  if (googlePushMs !== null && (snapshotMs === null || googlePushMs > snapshotMs)) {
    return {
      ...base,
      status: 'pending',
      summary,
      note: 'Sent to Google. Next check tomorrow morning.',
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
  };

  if (appleRow.kind === 'corrupt') {
    return { ...base, status: 'error', note: 'Could not read the saved Apple Maps check.' };
  }

  const appleMarkedMs = adminState.apple?.synced
    ? maxValidMs(adminState.apple.marked_at, adminState.settings.set_at)
    : null;

  if (appleRow.kind === 'missing') {
    if (adminState.settings.set && appleMarkedMs !== null) {
      return { ...base, status: 'pending', note: 'Marked updated in Apple Business. Next check tomorrow morning.' };
    }
    return { ...base, status: 'unknown', note: 'Apple Maps has not been checked yet.' };
  }

  const appleState = appleRow.data;
  const summary = appleWeekSummary(appleState.apple);

  if (appleState.ok === false) {
    const attemptAt = normalizeTimestamp(appleState.checkedAt) ?? appleRow.updatedAt;
    const readAt = normalizeTimestamp(appleState.readAt);
    return {
      ...base,
      status: 'error',
      summary,
      checkedAt: attemptAt,
      lastReadAt: readAt && readAt !== attemptAt ? readAt : null,
      note: 'We could not read Apple Maps on the last morning check. We will try again tomorrow.',
    };
  }

  if (!appleState.apple || typeof appleState.apple !== 'object') {
    return { ...base, status: 'error', note: 'Could not read the saved Apple Maps check.' };
  }

  const checkedAt =
    normalizeTimestamp(appleState.readAt) ?? normalizeTimestamp(appleState.checkedAt) ?? appleRow.updatedAt;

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
      note: 'Marked updated in Apple Business. Next check tomorrow morning.',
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
 * @param {{ now?: number }} [options]
 */
export function buildHoursSyncCheck(adminState, googleRow, appleRow, today, { now = Date.now() } = {}) {
  const adminHours = adminToPlaceHours(adminState.settings);
  const adminSummary = weekLines(adminHours.days).join(' · ');
  const sources = [
    buildGoogleSource(adminHours, adminState, googleRow, today, now),
    buildAppleSource(adminHours, adminState, appleRow, today, now),
  ];

  const awaitingInitialSave = !adminState.settings.set;
  const outOfSyncCount = sources.filter((s) => s.status === 'out_of_sync').length;
  const failedCount = sources.filter((s) => s.status === 'error').length;
  const staleCount = sources.filter((s) => s.status === 'stale').length;
  const pendingCount = sources.filter((s) => s.status === 'pending').length;
  const allSynced = !awaitingInitialSave && sources.every((s) => s.status === 'synced');

  return {
    allSynced,
    awaitingInitialSave,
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
 * Loads `settings:hours` and `settings:apple-hours` from D1 in one query,
 * logs any D1/parse/check errors on the server, and returns an explicit failure
 * object instead of silently hiding the card when D1 is unavailable.
 */
export async function loadHoursSyncCheckFromDb(db, adminState, today, { now = Date.now(), log = console } = {}) {
  if (!adminState?.settings) return null;
  const adminSummary = weekLines(adminToPlaceHours(adminState.settings).days).join(' · ');
  const failedResult = {
    allSynced: false,
    awaitingInitialSave: !adminState.settings.set,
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
    const res = await db
      .prepare("SELECT key, value, updated_at FROM settings WHERE key IN ('settings:hours', 'settings:apple-hours')")
      .all();
    const rows = new Map((res.results ?? []).map((r) => [r.key, r]));
    const googleRow = parseSyncRow(rows.get('settings:hours'));
    const appleRow = parseSyncRow(rows.get('settings:apple-hours'));

    if (googleRow.kind === 'corrupt') {
      log.error('[store-hours] Corrupt JSON in D1 settings:hours');
    }
    if (appleRow.kind === 'corrupt') {
      log.error('[store-hours] Corrupt JSON in D1 settings:apple-hours');
    }
    if (appleRow.kind === 'ok' && appleRow.data?.ok === false && appleRow.data?.error) {
      log.warn('[store-hours] Apple Maps morning check error:', appleRow.data.error);
    }

    return buildHoursSyncCheck(adminState, googleRow, appleRow, today, { now });
  } catch (err) {
    log.error('[store-hours] Failed to read hours sync check from D1:', err);
    return failedResult;
  }
}
