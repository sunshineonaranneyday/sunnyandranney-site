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

/** Fixed plain-English messages for OAuth redirect codes so the page never renders raw URL text. */
export const GBP_ERROR_MESSAGES = {
  expired_state: 'That Google sign-in expired. Click Connect Google and try again.',
  cancelled: 'Google connection was cancelled.',
  missing_code: 'Google did not return a sign-in code. Try again.',
  not_configured: 'Google sign-in is not configured on Medusa yet.',
  token_failed: 'Google could not finish sign-in. Click Connect Google and try again.',
  no_refresh_token:
    'Google did not return a refresh token. Remove Sunny & Ranney in your Google Account security settings and click Connect Google again.',
  missing_scope:
    'Google Business Profile permission was not granted. Click Connect Google again and allow access to manage your business listings.',
  api_not_approved:
    'Google Business Profile API access is not approved yet on this Google Cloud project (quota is 0). Submit Google’s Business Profile API access request first.',
  rate_limited: 'Google asked us to slow down. Wait a minute and click Connect Google again.',
  no_locations:
    'No Google Business Profile locations were found on that Google account. Sign in with the account that owns Sunny & Ranney’s listing.',
  google_failed: 'Google could not be connected. Try again.',
};

/** @param {string | null | undefined} code */
export function gbpErrorMessage(code) {
  if (!code) return null;
  return GBP_ERROR_MESSAGES[/** @type {keyof typeof GBP_ERROR_MESSAGES} */ (code)] ?? GBP_ERROR_MESSAGES.google_failed;
}

/**
 * Pure presentation model for the Google Business Profile card.
 * Returns the badge, a single non-redundant status line, and the exact action buttons to show.
 *
 * @param {{
 *   configured: boolean,
 *   live: boolean,
 *   ready: boolean,
 *   can_connect?: boolean,
 *   source?: 'env' | 'oauth' | null,
 *   needs_location?: boolean,
 *   connection_error?: string | null,
 *   account_email?: string | null,
 *   location_title?: string | null,
 *   location_address?: string | null,
 *   synced: boolean,
 *   synced_at: string | null,
 *   error: string | null,
 *   conflict: { differences: string[] } | null,
 * }} google
 * @param {boolean} isOwner
 * @param {boolean} settingsSet
 * @returns {{
 *   badge: { cls: string, label: string },
 *   statusLine: string,
 *   actions: Array<'retry' | 'send' | 'connect' | 'reconnect' | 'disconnect'>,
 * }}
 */
export function googlePanel(google, isOwner, settingsSet) {
  const place = [google.location_title, google.location_address].filter(Boolean).join(', ');
  const canConnect = google.can_connect !== false;
  const hasOauthRecord = google.source === 'oauth' || Boolean(google.needs_location) || Boolean(google.connection_error);

  const badge = (() => {
    if (google.conflict) return { cls: 'badge badge-warn', label: 'Google has other hours' };
    if (google.connection_error || google.error) return { cls: 'badge badge-alert', label: 'Google error' };
    if (google.needs_location) return { cls: 'badge badge-warn', label: 'Pick Google location' };
    if (!google.configured) return { cls: 'badge', label: 'Google not connected' };
    if (!google.live) return { cls: 'badge badge-warn', label: 'Google off (test copy)' };
    if (google.synced) return { cls: 'badge badge-approved', label: 'Google synced' };
    return { cls: 'badge badge-warn', label: 'Google needs push' };
  })();

  const statusLine = (() => {
    if (google.needs_location) {
      return isOwner
        ? 'Google is signed in. Choose Sunny & Ranney’s listing above to finish connecting.'
        : 'Google is signed in, waiting for the store owner to choose the Sunny & Ranney listing.';
    }
    if (google.connection_error) {
      return isOwner
        ? 'Reconnect Google Business Profile to resume automatic updates.'
        : 'Google Business Profile needs to be reconnected by the store owner.';
    }
    if (!google.configured) {
      if (!isOwner) return 'Google is not connected yet. Ask the store owner to connect Google Business Profile.';
      return canConnect
        ? 'Connect your Google Business Profile once. After that, every save updates Google automatically.'
        : 'Google sign-in is not configured on Medusa yet. Once configured, click Connect Google here.';
    }
    if (!google.live) {
      return `Connected${place ? ` to ${place}` : ''}, but this is a test copy so Google is not changed.`;
    }
    if (google.synced && google.synced_at) {
      return `Synced with ${place || 'Google'} (${formatEasternWhen(google.synced_at)})${google.account_email ? ` via ${google.account_email}` : ''}. Every save updates Google automatically.`;
    }
    return `Connected to ${place || 'Google'}${google.account_email ? ` via ${google.account_email}` : ''}. Every save updates your Google listing automatically.`;
  })();

  /** @type {Array<'retry' | 'send' | 'connect' | 'reconnect' | 'disconnect'>} */
  const actions = [];
  if (google.ready && !google.conflict && !google.synced && settingsSet) {
    actions.push(google.error ? 'retry' : 'send');
  }
  if (isOwner && google.source !== 'env') {
    if (!google.configured && !google.needs_location && !google.connection_error) {
      if (canConnect) actions.push('connect');
    } else if (hasOauthRecord) {
      if (canConnect) actions.push('reconnect');
      actions.push('disconnect');
    }
  }

  return { badge, statusLine, actions };
}

/**
 * Fixed copy for the short codes Medusa puts in `?google_error=` after the Google sign-in.
 * The page never shows the raw parameter: anyone can send a link with their own words in it.
 */
export const GOOGLE_ERROR_COPY = {
  expired_state: 'That Google sign-in expired. Click Connect Google and try again.',
  cancelled: 'Google connection was cancelled.',
  missing_code: 'Google did not finish the sign-in. Try again.',
  not_configured: 'Google sign-in is not set up on the server yet.',
  token_failed: 'Google could not finish the sign-in. Click Connect Google and try again.',
  no_refresh_token:
    'Google did not keep the connection. Remove Sunny & Ranney under Third-party access in your Google Account, then click Connect Google again.',
  missing_scope:
    'Google did not grant permission to manage the listing. Click Connect Google again and allow managing your business listings.',
  api_not_approved: 'Google has not approved Business Profile access for this project yet.',
  rate_limited: 'Google asked us to slow down. Wait a minute and click Connect Google again.',
  no_locations:
    'That Google account has no Business Profile listings. Sign in with the account that owns the Sunny & Ranney listing.',
  google_failed: 'Google could not be connected. Try again.',
};

/** @param {string | null | undefined} code */
export function googleErrorMessage(code) {
  if (!code) return null;
  return Object.hasOwn(GOOGLE_ERROR_COPY, code)
    ? GOOGLE_ERROR_COPY[/** @type {keyof typeof GOOGLE_ERROR_COPY} */ (code)]
    : GOOGLE_ERROR_COPY.google_failed;
}

/**
 * @typedef {{
 *   configured: boolean, live: boolean, ready: boolean, can_connect?: boolean,
 *   source?: 'env' | 'oauth' | null, needs_location?: boolean,
 *   location_title?: string | null, location_address?: string | null, account_email?: string | null,
 *   synced: boolean, synced_at: string | null, error: string | null, conflict: unknown,
 * }} GoogleState
 * @typedef {'push' | 'connect' | 'reconnect' | 'disconnect'} GoogleAction
 */

/**
 * Everything the Google Business Profile panel shows, from the real state, in one place:
 * the badge, at most one status line, the push button's label and the buttons to show.
 * @param {GoogleState} google
 * @param {{ isOwner: boolean, hoursSaved: boolean }} ctx
 * @returns {{
 *   badge: { tone: 'neutral' | 'warn' | 'alert' | 'ok', label: string },
 *   status: string | null,
 *   pushLabel: string,
 *   actions: GoogleAction[],
 * }}
 */
export function googlePanel(google, { isOwner, hoursSaved }) {
  const canConnect = google.can_connect !== false;
  const listing = google.location_title
    ? `${google.location_title}${google.location_address ? ` (${google.location_address})` : ''}`
    : 'your Google listing';
  const via = google.account_email ? `, signed in as ${google.account_email}` : '';
  const testCopy = google.configured && !google.live;

  /** @type {GoogleAction[]} */
  const actions = [];
  const canPush = hoursSaved && google.ready && google.live && !google.synced && !google.conflict && !google.needs_location;
  if (canPush) actions.push('push');
  if (isOwner && canConnect && !google.configured && !google.needs_location) actions.push('connect');
  if (isOwner && (google.source === 'oauth' || google.needs_location)) {
    if (canConnect) actions.push('reconnect');
    actions.push('disconnect');
  }

  const badge = (() => {
    if (google.conflict) return { tone: /** @type {const} */ ('warn'), label: 'Google has other hours' };
    if (google.needs_location) return { tone: /** @type {const} */ ('warn'), label: 'Pick Google listing' };
    if (google.error) return { tone: /** @type {const} */ ('alert'), label: 'Google error' };
    if (google.synced) return { tone: /** @type {const} */ ('ok'), label: 'Google up to date' };
    if (!google.configured) return { tone: /** @type {const} */ ('neutral'), label: 'Google not connected' };
    if (testCopy) return { tone: /** @type {const} */ ('warn'), label: 'Google off (test copy)' };
    return { tone: /** @type {const} */ ('warn'), label: 'Google not updated yet' };
  })();

  const status = (() => {
    // The location picker, conflict and error boxes already say what is wrong and what to do.
    if (google.needs_location || google.conflict || google.error) return null;
    if (!google.configured) {
      if (!isOwner) return 'Google is not connected yet. Ask Peter Ranney to connect Google Business Profile.';
      return canConnect
        ? 'Connect Google Business Profile once. After that, every save updates Google.'
        : 'Google sign-in is not set up on the server yet, so Google cannot be connected here.';
    }
    if (testCopy) return `Connected to ${listing}${via}. This is a test copy, so saves here do not change Google.`;
    if (google.synced) {
      const when = google.synced_at ? ` (updated ${formatEasternWhen(google.synced_at)})` : '';
      return `Connected to ${listing}${via}. Google has the saved hours${when}. Every save updates Google.`;
    }
    if (!hoursSaved) return `Connected to ${listing}${via}. Save hours here to send them to Google.`;
    return `Connected to ${listing}${via}. Google does not have the saved hours yet.`;
  })();

  return { badge, status, pushLabel: google.error ? 'Retry Google sync' : 'Send hours to Google', actions };
}
