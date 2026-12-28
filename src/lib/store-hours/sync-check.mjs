/**
 * Compares Admin/POS store hours against every live place customers see them:
 *  - Google, the website, and the weekly email (D1 `settings:hours`, synced each morning from Google Places)
 *  - Apple Maps (D1 `settings:apple-hours`, read each morning from maps.apple.com)
 *
 * Pure JS (no Node or browser APIs) so both the server and unit tests run it directly.
 */

import { compareHours, dateText, fixLines, googleRanges, rangesText } from '../apple-hours.mjs';
import { weekLines } from '../store-hours.mjs';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK_MON_FIRST = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const BY_UTC_DAY = DAY_NAMES;

const sameRanges = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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

/** 'YYYY-MM-DD' plus n days */
function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const weekdayOf = (iso) => BY_UTC_DAY[new Date(`${iso}T12:00:00Z`).getUTCDay()];

/**
 * Compares Admin hours against the D1 `settings:hours` snapshot (which powers the website,
 * weekly email, StaciChat, and Schedule, synced each morning from Google Places).
 * Holiday overrides are compared across the next 7 days (`today` through `today + 6`)
 * because Google Places only exposes special days for the coming week.
 *
 * @param {{ days: any[], holidays: any[] }} adminHours
 * @param {{ days?: any[], holidays?: any[] } | null | undefined} googleHours
 * @param {string} today YYYY-MM-DD
 * @returns {{ status: 'synced' | 'out_of_sync' | 'unknown', summary: string | null, diffs: string[], note: string | null }}
 */
export function compareAdminToGoogleSite(adminHours, googleHours, today) {
  if (!googleHours || !Array.isArray(googleHours.days) || googleHours.days.length === 0) {
    return {
      status: 'unknown',
      summary: null,
      diffs: [],
      note: 'Google and website hours have not synced into D1 yet.',
    };
  }

  const aWeek = Object.fromEntries(WEEK_MON_FIRST.map((d) => [d, googleRanges(adminHours.days.find((x) => x.day === d))]));
  const gWeek = Object.fromEntries(WEEK_MON_FIRST.map((d) => [d, googleRanges(googleHours.days.find((x) => x.day === d))]));
  /** @type {string[]} */
  const diffs = [];

  for (const day of WEEK_MON_FIRST) {
    if (!sameRanges(aWeek[day], gWeek[day])) {
      diffs.push(`${day}: shows ${rangesText(gWeek[day])} (Admin has ${rangesText(aWeek[day])})`);
    }
  }

  const aSpecial = new Map((adminHours.holidays ?? []).map((h) => [h.date, googleRanges(h)]));
  const gSpecial = new Map((googleHours.holidays ?? []).map((h) => [h.date, googleRanges(h)]));
  for (let i = 0; i < 7; i++) {
    const date = addDays(today, i);
    if (!aSpecial.has(date) && !gSpecial.has(date)) continue;
    const day = weekdayOf(date);
    const a = aSpecial.get(date) ?? aWeek[day];
    const g = gSpecial.get(date) ?? gWeek[day];
    if (sameRanges(a, g)) continue;
    if (sameRanges(a, aWeek[day]) && !gSpecial.has(date)) continue;
    if (sameRanges(g, gWeek[day]) && !aSpecial.has(date)) continue;
    diffs.push(`${dateText(date)}: shows ${rangesText(g)} (Admin has ${rangesText(a)})`);
  }

  return {
    status: diffs.length === 0 ? 'synced' : 'out_of_sync',
    summary: weekLines(googleHours.days).join(' · '),
    diffs,
    note: null,
  };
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
 * Compares Admin hours against the last Apple Maps read stored in D1 `settings:apple-hours`.
 * Reuses `compareHours` and `fixLines` from `apple-hours.mjs` so there is one comparison engine.
 *
 * @param {{ days: any[], holidays: any[] }} adminHours
 * @param {{ ok?: boolean, checkedAt?: string, readAt?: string, apple?: any, error?: string } | null | undefined} appleState
 * @param {string | null} updatedAt
 * @param {string} today YYYY-MM-DD
 */
export function compareAdminToAppleMaps(adminHours, appleState, updatedAt, today) {
  if (!appleState) {
    return {
      status: /** @type {const} */ ('unknown'),
      summary: null,
      checkedAt: normalizeTimestamp(updatedAt),
      diffs: /** @type {string[]} */ ([]),
      note: 'Apple Maps has not been checked yet. The daily check runs every morning.',
    };
  }
  const checkedAt = normalizeTimestamp(appleState.readAt ?? appleState.checkedAt ?? updatedAt);
  if (appleState.ok === false || !appleState.apple) {
    return {
      status: /** @type {const} */ ('error'),
      summary: null,
      checkedAt,
      diffs: /** @type {string[]} */ ([]),
      note: appleState.error || 'Could not read Apple Maps during the last check.',
    };
  }

  const compared = compareHours(adminHours, appleState.apple, { today });
  const lines = fixLines(compared.fixes, adminHours);
  const diffs = lines.map((line) => {
    if (!line.now) return `${line.what}: ${line.set}`;
    const cleanNow = line.now.replace(/^Apple Maps (?:says|shows)\s+/i, '');
    const cleanSet = line.set.replace(/^Open\s+/i, '');
    return `${line.what}: shows ${cleanNow} (Admin has ${cleanSet})`;
  });

  return {
    status: /** @type {'synced' | 'out_of_sync'} */ (compared.matches ? 'synced' : 'out_of_sync'),
    summary: appleWeekSummary(appleState.apple),
    checkedAt,
    diffs,
    note: null,
  };
}

/**
 * Full cross-channel hours sync check shown on Admin > Customers > Store hours.
 *
 * @param {{
 *   set: boolean,
 *   regular: Array<{ day: number, closed: boolean, open: string, close: string }>,
 *   holidays: Array<{ date: string, label?: string, closed: boolean, open: string, close: string }>,
 * }} adminSettings
 * @param {{ data: any, updatedAt: string | null } | null} d1Hours
 * @param {{ data: any, updatedAt: string | null } | null} d1Apple
 * @param {string} today YYYY-MM-DD
 */
export function buildHoursSyncCheck(adminSettings, d1Hours, d1Apple, today) {
  const adminHours = adminToPlaceHours(adminSettings);
  const adminSummary = weekLines(adminHours.days).join(' · ');

  const googleSite = compareAdminToGoogleSite(adminHours, d1Hours?.data ?? null, today);
  const appleMaps = compareAdminToAppleMaps(adminHours, d1Apple?.data ?? null, d1Apple?.updatedAt ?? null, today);

  const sources = [
    {
      id: /** @type {const} */ ('google_website'),
      label: 'Google, website & weekly email',
      status: googleSite.status,
      summary: googleSite.summary,
      checkedAt: normalizeTimestamp(d1Hours?.updatedAt),
      note: googleSite.note,
      diffs: googleSite.diffs,
    },
    {
      id: /** @type {const} */ ('apple_maps'),
      label: 'Apple Maps',
      status: appleMaps.status,
      summary: appleMaps.summary,
      checkedAt: appleMaps.checkedAt,
      note: appleMaps.note,
      diffs: appleMaps.diffs,
    },
  ];

  const outOfSyncCount = sources.filter((s) => s.status === 'out_of_sync').length;
  const issueCount = sources.filter((s) => s.status === 'error' || s.status === 'unknown').length;

  return {
    allSynced: outOfSyncCount === 0 && issueCount === 0,
    outOfSyncCount,
    issueCount,
    adminSummary,
    sources,
  };
}
