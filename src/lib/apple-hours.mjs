/**
 * Apple Maps' hours for the store, checked against Google's
 * ===========================================================================
 * Google is where the store's hours are set. The hours-sync worker reads them every morning into
 * D1 (settings:hours), and the website and the weekly email show them from there. Apple Maps keeps
 * its own copy, typed into Apple Business by hand, and nothing updates it: Apple's listings API is
 * only for listing companies it approves. The organization's own API key (Settings > API in Apple
 * Business, a BUSINESSAPI client) is the device API; on Nov 29, 2026 Apple gave it a token that
 * read the organization's users and got 401 "Invalid Token" from the listings API. That night Apple
 * Maps had Sunday and Monday closed while Google had them open 11am–2pm.
 *
 * So every morning a GitHub Action (.github/workflows/apple-hours.yml, scripts/apple-hours-read.mjs)
 * reads the store's public Apple Maps page and hands the hours to the hours-sync worker, which
 * compares them with Google's (apple-hours-run.mjs) and emails the exact change to make in Apple
 * Business. The Action reads the page because maps.apple.com answers Cloudflare's workers with a 403.
 *
 * Apple's page carries the place as JSON, in <script id="shell-props">: a BUSINESS_HOURS component
 * with one entry per kind of hours (the same model Apple's own page draws from, in its 147.js):
 *  - NORMAL, the usual week;
 *  - SPECIAL, with a start and an end in Apple's clock (seconds from Jan 1, 2001 UTC) and the
 *    hours for the days between them;
 *  - TEMPORARY_CLOSURE and PERMANENT_CLOSURE, the store shut.
 * weeklyHours lists the open days, each with its times in seconds from midnight; a day it doesn't
 * list is closed. Nov 29, 2026: [{ day: [TUESDAY…SATURDAY], timeRange: [{ from: 36000, to: 61200 }] }].
 *
 * No Node or browser APIs: the worker, the Action's script and the tests all use it.
 */

import { C, SANS, button, esc, label, panel, shell } from './email-look.mjs';
import { clock, holidayName, weekLines } from './store-hours.mjs';

/** The store on Apple Maps (its place ID, from the place page's address) */
export const APPLE_PLACE_ID = 'I25CA0D4E6B29E252';
export const APPLE_MAPS_URL = `https://maps.apple.com/place?place-id=${APPLE_PLACE_ID}`;
export const APPLE_BUSINESS_URL = 'https://business.apple.com/';
export const TZ = 'America/New_York';

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** getUTCDay() order, as Apple's daysIndex counts them */
const BY_INDEX = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DASH = '\u2013';
const DAY = 86400;
/** Apple's clock starts Jan 1, 2001 UTC: 978,307,200 seconds after the Unix one */
const APPLE_EPOCH = 978307200;

/** @typedef {[number, number][]} Ranges  a day's open times, seconds from midnight; [] is closed */
/** @typedef {{ name: string, week: Record<string, Ranges>, specials: { date: string, hours: Ranges }[], closure: null | 'temporary' | 'permanent', noHours: boolean }} AppleHours */

// ─── Reading Apple's page ────────────────────────────────────────────

/** The page's own data: the JSON in <script id="shell-props">, or null */
export function shellProps(html) {
  const m = /<script[^>]*\bid=["']shell-props["'][^>]*>([\s\S]*?)<\/script>/i.exec(String(html || ''));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** Times in seconds, in order, a close at or past midnight kept after its open */
function cleanRanges(list) {
  return (Array.isArray(list) ? list : [])
    .map((r) => [Number(r?.from), Number(r?.to)])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
    .map(([a, b]) => [a, b <= a ? b + DAY : b])
    .map(([a, b]) => [a, b >= DAY - 60 && b <= DAY ? DAY : b])
    .sort((x, y) => x[0] - y[0]);
}

/** One hours entry's days → Ranges, from weeklyHours (or its calendar when weeklyHours is missing); days not listed are closed */
function entryWeek(entry) {
  const week = Object.fromEntries(WEEK.map((d) => [d, []]));
  if (Array.isArray(entry?.weeklyHours)) {
    for (const w of entry.weeklyHours) {
      const ranges = cleanRanges(w?.timeRange ?? w?.timeRanges);
      for (const day of w?.day ?? w?.days ?? []) {
        const name = WEEK.find((d) => d.toUpperCase() === String(day).toUpperCase());
        if (name) week[name] = ranges;
      }
    }
  } else if (Array.isArray(entry?.calendar)) {
    for (const c of entry.calendar) {
      const ranges = cleanRanges(c?.timeRanges);
      for (const i of c?.daysIndex ?? []) if (BY_INDEX[i]) week[BY_INDEX[i]] = ranges;
    }
  }
  return week;
}

/** A moment as its date in Roswell, 'YYYY-MM-DD' */
export function localDate(ms, tz = TZ) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Apple's clock (seconds from 2001) → ms since 1970, or null */
const appleMs = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : (APPLE_EPOCH + Number(v)) * 1000);

/**
 * The dates a SPECIAL entry covers. Each day is read at its middle (start + 12 hours, then a day at a
 * time), so it lands on the right date whether Apple counts days from midnight in Roswell or in UTC.
 */
function specialDates(entry) {
  const start = appleMs(entry?.start);
  if (start === null) return [];
  const end = appleMs(entry?.end) ?? start + DAY * 1000;
  const dates = [];
  for (let t = start + 12 * 3600e3; t < Math.max(end, start + 13 * 3600e3) && dates.length < 62; t += DAY * 1000) dates.push(localDate(t));
  return [...new Set(dates)];
}

const weekdayOf = (iso) => BY_INDEX[new Date(`${iso}T12:00:00Z`).getUTCDay()];

/**
 * The store's hours as Apple Maps shows them, out of its place page.
 * → { ok: true, hours: AppleHours } or { ok: false, error } when the page isn't one Apple's own script could draw.
 * @param {string} html
 * @param {{ now?: number }} [o] now decides whether a temporary closure is on
 * @returns {{ ok: true, hours: AppleHours } | { ok: false, error: string }}
 */
export function appleHoursFromHtml(html, { now = Date.now() } = {}) {
  const props = shellProps(html);
  if (!props) return { ok: false, error: 'Apple Maps sent a page without its place data (no shell-props JSON).' };
  const cache = props?.initialState?.placeCache;
  const places = cache && typeof cache === 'object' ? Object.values(cache) : [];
  if (places.length !== 1) return { ok: false, error: `Apple Maps' page held ${places.length} places, not the store alone.` };
  const components = Array.isArray(places[0]?.component) ? places[0].component : [];
  if (!components.length) return { ok: false, error: 'Apple Maps sent the place with nothing in it.' };
  const entity = components.find((c) => c?.type === 'COMPONENT_TYPE_ENTITY')?.value?.[0]?.entity;
  const name = entity?.name?.find?.((n) => /^en/i.test(n?.locale || ''))?.stringValue ?? entity?.name?.[0]?.stringValue ?? '';
  const hoursComponent = components.find((c) => c?.type === 'COMPONENT_TYPE_BUSINESS_HOURS');
  const entries = (Array.isArray(hoursComponent?.value) ? hoursComponent.value : []).map((v) => v?.businessHours).filter(Boolean);

  const normal = entries.find((e) => e.hoursType === 'NORMAL' || !e.hoursType);
  const week = entryWeek(normal);
  const specials = [];
  for (const e of entries.filter((x) => x.hoursType === 'SPECIAL')) {
    const days = entryWeek(e);
    for (const date of specialDates(e)) specials.push({ date, hours: days[weekdayOf(date)] });
  }
  specials.sort((a, b) => a.date.localeCompare(b.date));
  const shut = (type) =>
    entries.some((e) => {
      if (e.hoursType !== type) return false;
      const from = appleMs(e.start);
      const to = appleMs(e.end);
      return (from === null || now >= from) && (to === null || now < to);
    });
  const closure = shut('PERMANENT_CLOSURE') ? 'permanent' : shut('TEMPORARY_CLOSURE') ? 'temporary' : null;
  return { ok: true, hours: { name, week, specials, closure, noHours: !normal } };
}

// ─── Google's hours in the same terms ────────────────────────────────

const secs = (hhmm) => {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return h * 3600 + m * 60;
};

/** One of Google's days (settings:hours) → Ranges */
export function googleRanges(d) {
  if (!d || d.closed) return [];
  return cleanRanges([{ from: secs(d.open), to: d.close === '23:59' ? DAY : secs(d.close) }]);
}

// ─── Comparing ───────────────────────────────────────────────────────

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 'YYYY-MM-DD' plus n days */
export function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * What Apple Maps needs changed so it says what Google says.
 * The usual week day by day, then each date of the week from `today` that Google or Apple has
 * special hours for (Google lists special days only for the coming 7 days, so later ones can't be
 * compared yet), then a closure Apple shows. A date whose only difference is the usual week's isn't
 * listed twice.
 * @param {{ days: { day: string, open: string, close: string, closed: boolean }[], holidays?: { date: string, open: string, close: string, closed: boolean }[] }} google
 * @param {AppleHours} apple
 * @param {{ today: string, windowEnd?: string }} o
 * @returns {{ matches: boolean, fixes: Fix[] }}
 *
 * @typedef {{ kind: 'closure', closure: 'temporary' | 'permanent' }
 *   | { kind: 'noHours' }
 *   | { kind: 'day', day: string, google: Ranges, apple: Ranges }
 *   | { kind: 'date', date: string, google: Ranges, apple: Ranges }} Fix
 */
export function compareHours(google, apple, { today, windowEnd }) {
  const gWeek = Object.fromEntries(WEEK.map((d) => [d, googleRanges(google.days.find((x) => x.day === d))]));
  /** @type {Fix[]} */
  const fixes = [];
  if (apple.closure) fixes.push({ kind: 'closure', closure: apple.closure });
  if (apple.noHours) fixes.push({ kind: 'noHours' });
  else for (const day of WEEK) if (!same(gWeek[day], apple.week[day])) fixes.push({ kind: 'day', day, google: gWeek[day], apple: apple.week[day] });

  const gSpecial = new Map((google.holidays ?? []).map((h) => [h.date, googleRanges(h)]));
  const aSpecial = new Map(apple.specials.map((s) => [s.date, s.hours]));
  for (let i = 0; i < 7; i++) {
    const date = addDays(today, i);
    if (windowEnd && date > windowEnd) break;
    if (!gSpecial.has(date) && !aSpecial.has(date)) continue;
    const day = weekdayOf(date);
    const g = gSpecial.get(date) ?? gWeek[day];
    const a = aSpecial.get(date) ?? (apple.noHours ? [] : apple.week[day]);
    if (same(g, a)) continue;
    // Only the usual week differs on this date: the day's own line covers it
    if (same(g, gWeek[day]) && !aSpecial.has(date)) continue;
    fixes.push({ kind: 'date', date, google: g, apple: a });
  }
  return { matches: fixes.length === 0, fixes };
}

/** The same fixes always give the same text, so an email repeats only when something changed */
export const fingerprint = (fixes) => JSON.stringify(fixes);

// ─── Words ───────────────────────────────────────────────────────────

/** "11am–2pm", "10am–1pm, 2pm–5pm" or "Closed" */
export function rangesText(ranges) {
  if (!ranges?.length) return 'Closed';
  const hhmm = (s) => {
    const t = ((s % DAY) + DAY) % DAY;
    return `${String(Math.floor(t / 3600)).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}`;
  };
  return ranges.map(([a, b]) => (a === 0 && b === DAY ? 'Open 24 hours' : `${clock(hhmm(a))}${DASH}${b === DAY ? '12am' : clock(hhmm(b))}`)).join(', ');
}

/** "Thanksgiving, Thu, Nov 26" or "Wednesday, Nov 25" */
export function dateText(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  const md = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const name = holidayName(iso);
  const day = BY_INDEX[d.getUTCDay()];
  return name ? `${name}, ${day.slice(0, 3)}, ${md}` : `${day}, ${md}`;
}

/** "Christmas Eve" or "Wed, Nov 25", for a subject line */
function shortDate(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  return holidayName(iso) ?? `${BY_INDEX[d.getUTCDay()].slice(0, 3)}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** Each fix as the one line Apple Business needs: what to set, and what Apple Maps says now */
export function fixLines(fixes, google) {
  return fixes.map((f) => {
    if (f.kind === 'closure') {
      return f.closure === 'permanent'
        ? { what: 'Closed for good', set: 'Apple Maps says the store has closed for good. Mark the location open.', now: '' }
        : { what: 'Temporarily closed', set: 'Apple Maps says the store is temporarily closed. Turn that off.', now: '' };
    }
    if (f.kind === 'noHours') return { what: 'Every day', set: weekLines(google.days).join('; '), now: 'Apple Maps shows no hours' };
    const when = f.kind === 'day' ? f.day : dateText(f.date);
    const set = f.google.length ? `Open ${rangesText(f.google)}` : 'Closed';
    const now = rangesText(f.apple);
    return { what: when, set, now: `Apple Maps says ${now === 'Closed' ? 'closed' : now}`, special: f.kind === 'date' };
  });
}

/** "Sunday and Monday", "Sunday, Monday and Christmas Eve" */
function listWords(words) {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

// ─── The emails ──────────────────────────────────────────────────────

const KICKER = 'Apple Maps hours';

const linkRow = (href, text) =>
  `<tr><td style="padding:0 4px 18px;font-family:${SANS};font-size:15px;line-height:22px;"><a href="${esc(href)}" style="color:${C.teal};text-decoration:underline;">${esc(text)}</a></td></tr>`;

function changesPanel(lines) {
  const rows = lines
    .map(
      (l) =>
        `<tr><td style="padding:0 0 12px;font-family:${SANS};vertical-align:top;">` +
        `<p style="margin:0;font-size:16px;line-height:22px;font-weight:700;color:${C.ink};">${esc(l.what)}: ${esc(l.set)}</p>` +
        (l.now ? `<p style="margin:2px 0 0;font-size:14px;line-height:20px;color:${C.muted};">${esc(l.now)}</p>` : '') +
        `</td></tr>`,
    )
    .join('');
  return panel(`${label('Change in Apple Business')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`, { accent: true });
}

function stepsPanel(hasSpecial) {
  const steps = [
    'Sign in at business.apple.com.',
    'Open Brands, then Locations, then Sunny & Ranney on Oak Street.',
    hasSpecial ? 'Change Hours, and add a date that isn’t the usual week under Special Hours. Then save.' : 'Change Hours, then save.',
  ];
  const items = steps.map((s, i) => `<p style="margin:0 0 8px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.ink};">${i + 1}. ${esc(s)}</p>`).join('');
  return panel(`${label('How')}${items}`);
}

/**
 * The email when Apple Maps doesn't match Google: each change to make, and how.
 * @param {Fix[]} fixes
 * @param {{ days: any[] }} google
 * @param {{ reminder?: boolean }} [o] reminder: the same changes are still needed, days after the first email
 */
export function fixEmail(fixes, google, { reminder = false } = {}) {
  const lines = fixLines(fixes, google);
  const closure = fixes.find((f) => f.kind === 'closure');
  const named = fixes.filter((f) => f.kind === 'day' || f.kind === 'date').map((f) => (f.kind === 'day' ? f.day : shortDate(f.date)));
  const what = closure
    ? `Apple Maps says Sunny & Ranney is ${closure.closure === 'permanent' ? 'closed for good' : 'temporarily closed'}`
    : fixes.some((f) => f.kind === 'noHours')
      ? 'Apple Maps shows no hours for Sunny & Ranney'
      : `Apple Maps has the wrong hours for ${listWords(named)}`;
  const subject = `${reminder ? 'Still to fix: ' : ''}${what}`;
  const first = lines[0];
  const preheader = first.now ? `${first.what}: ${first.set}. ${first.now}.` : first.set;
  const intro = `${reminder ? 'Apple Maps still doesn’t match Google. ' : ''}Google is where the store’s hours are set, and the website shows them from there. Apple Maps keeps its own copy, so it has to be changed by hand in Apple Business to match.`;
  const hasSpecial = lines.some((l) => l.special);
  const footnote = 'Apple Maps is checked against Google every morning. Once it matches, one email says so. Until then this one comes again every 3 days.';
  const html = shell({
    kicker: KICKER,
    title: subject,
    preheader,
    heading: closure ? 'Apple Maps says the store is closed' : 'Apple Maps doesn’t match Google',
    intro,
    body: changesPanel(lines) + stepsPanel(hasSpecial) + button(APPLE_BUSINESS_URL, 'Open Apple Business') + linkRow(APPLE_MAPS_URL, 'See the store on Apple Maps'),
    footnote,
  });
  const text = [
    intro,
    '',
    'Change in Apple Business:',
    ...lines.map((l) => `- ${l.what}: ${l.set}${l.now ? ` (${l.now})` : ''}`),
    '',
    'How:',
    '1. Sign in at business.apple.com.',
    '2. Open Brands, then Locations, then Sunny & Ranney on Oak Street.',
    hasSpecial ? '3. Change Hours, and add a date that isn’t the usual week under Special Hours. Then save.' : '3. Change Hours, then save.',
    '',
    `Open Apple Business: ${APPLE_BUSINESS_URL}`,
    `See the store on Apple Maps: ${APPLE_MAPS_URL}`,
    '',
    footnote,
  ].join('\n');
  return { subject, html, text };
}

/** The one email once Apple Maps matches Google again */
export function fixedEmail(google) {
  const subject = 'Apple Maps has the store’s hours right now';
  const week = weekLines(google.days);
  const intro = 'Apple Maps now shows the same hours as Google for Sunny & Ranney. There’s nothing more to change.';
  const footnote = 'Apple Maps is checked against Google every morning. If it stops matching, an email says what to change.';
  const rows = week.map((l) => `<p style="margin:0 0 8px;font-family:${SANS};font-size:16px;line-height:22px;color:${C.ink};">${esc(l)}</p>`).join('');
  const html = shell({ kicker: KICKER, title: subject, preheader: week.join(' · '), heading: 'Apple Maps matches Google', intro, body: panel(`${label('The hours on both')}${rows}`) + linkRow(APPLE_MAPS_URL, 'See the store on Apple Maps'), footnote });
  const text = [intro, '', 'The hours on both:', ...week.map((l) => `- ${l}`), '', `See the store on Apple Maps: ${APPLE_MAPS_URL}`, '', footnote].join('\n');
  return { subject, html, text };
}

/** For whoever looks after the check: it hasn't been able to read Apple Maps */
export function unreadableEmail({ since, error }) {
  const subject = 'The Apple Maps hours check can’t read Apple Maps';
  const when = new Date(since).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' });
  const intro = `Since ${when} the morning check hasn’t been able to read the store’s Apple Maps page, so it can’t tell whether Apple’s hours match Google’s.`;
  const footnote = 'The check is the Apple Maps hours GitHub Action in the sunnyandranney-site repository, which hands Apple’s hours to the hours-sync worker. This email goes once; the next one comes after the check works again and then fails.';
  const html = shell({
    kicker: KICKER,
    title: subject,
    preheader: error || intro,
    heading: 'The Apple Maps check needs a look',
    intro,
    body: panel(`${label('Last error')}<p style="margin:0 0 8px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.ink};">${esc(error || 'No word from the check.')}</p>`, { wash: true }) + linkRow(APPLE_MAPS_URL, 'Compare Apple Maps by hand'),
    footnote,
  });
  const text = [intro, '', `Last error: ${error || 'No word from the check.'}`, '', `Compare Apple Maps by hand: ${APPLE_MAPS_URL}`, '', footnote].join('\n');
  return { subject, html, text };
}
