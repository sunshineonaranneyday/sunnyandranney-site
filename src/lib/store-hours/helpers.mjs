/**
 * Pure store-hours helpers shared between the admin UI and tests.
 */

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** @param {string} raw */
export function isValidCalendarDate(raw) {
  if (!DATE_RE.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

/**
 * Only an https link on Apple's Business portal.
 * @param {string | null | undefined} raw
 */
export function appleBusinessLink(raw) {
  const text = raw?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:') return null;
    return url.hostname === 'business.apple.com' || url.hostname === 'businessconnect.apple.com' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} open
 * @param {string} close
 */
export function timeError(open, close) {
  if (!open || !close) return 'Enter both times.';
  if (close <= open) return 'Closing time must be after opening time.';
  return null;
}

/**
 * @param {number} year
 * @param {number} month
 * @param {number} weekday
 * @param {number} nth
 */
function nthWeekday(year, month, weekday, nth) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * @param {number} year
 * @param {number} month
 * @param {number} weekday
 */
function lastWeekday(year, month, weekday) {
  const lastDate = new Date(Date.UTC(year, month, 0));
  const diff = (lastDate.getUTCDay() - weekday + 7) % 7;
  const day = lastDate.getUTCDate() - diff;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Upcoming US retail holidays (date and name only; never guesses closed vs open hours).
 * @param {string} today YYYY-MM-DD
 * @returns {Array<{ date: string, label: string }>}
 */
export function upcomingHolidayPresets(today) {
  const year = Number(today.slice(0, 4));
  const candidates = [year, year + 1].flatMap((y) => [
    { date: `${y}-01-01`, label: "New Year's Day" },
    { date: lastWeekday(y, 5, 1), label: 'Memorial Day' },
    { date: `${y}-07-04`, label: 'Independence Day' },
    { date: nthWeekday(y, 9, 1, 1), label: 'Labor Day' },
    { date: nthWeekday(y, 11, 4, 4), label: 'Thanksgiving' },
    { date: `${y}-12-24`, label: 'Christmas Eve' },
    { date: `${y}-12-25`, label: 'Christmas Day' },
  ]);
  const seen = new Set();
  return candidates
    .filter((c) => c.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .filter((c) => {
      if (seen.has(c.label)) return false;
      seen.add(c.label);
      return true;
    });
}

/** @param {string} iso */
export function formatEasternWhen(iso) {
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/New_York',
  });
}
