/**
 * The Apple Maps hours check, run by the hours-sync worker
 * ===========================================================================
 * Each morning the Apple Maps hours GitHub Action (scripts/apple-hours-read.mjs) posts the store's
 * Apple Maps page to the worker's POST /apple. runAppleCheck() reads it (apple-hours.mjs), compares
 * it with Google's hours in D1 (settings:hours, which the worker kept from Google that morning) and
 * decides what to send:
 *  - Apple doesn't match: the changes to make, to APPLE_HOURS_TO. The same changes again after
 *    3 days if they're still needed; different changes at once.
 *  - Apple matches again after that email: one email saying so.
 *  - Apple's page couldn't be read 3 mornings running, or there's been no word from the Action for
 *    3 days (the worker's own morning run looks): once, to APPLE_HOURS_ALERT_TO (or APPLE_HOURS_TO).
 * A send that fails is tried again the next morning; nothing is marked sent until it went.
 *
 * D1 settings 'settings:apple-hours' keeps the last check, and GET /apple shows it: Apple's hours,
 * the changes needed, when it last read Apple, and what was emailed when. No addresses: who it goes
 * to lives in the worker's secrets, because this repo is public.
 */

import { appleHoursFromHtml, compareHours, fingerprint, fixEmail, fixedEmail, localDate, unreadableEmail } from './apple-hours.mjs';

export const STATE_KEY = 'settings:apple-hours';
export const FROM = { email: 'reports@mail.sunnyandranney.com', name: 'Sunny & Ranney' };
const DAY_MS = 86400e3;
/** The same changes are emailed again after this long */
export const REMIND_AFTER_MS = 3 * DAY_MS;
/** Apple's page unreadable this long (the third morning in a row) before anyone hears */
export const UNREADABLE_AFTER_MS = 2 * DAY_MS;
/** No check at all for this long: the Action has stopped */
export const STALE_AFTER_MS = 3 * DAY_MS;

export const addresses = (v) =>
  String(v || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

/**
 * What to send after a check, and the state to keep once it has gone. Pure.
 * @param {any} prev the last state, or null
 * @param {{ ok: true, apple: any, matches: boolean, fixes: any[] } | { ok: false, error: string, since?: string }} check
 * @param {{ now: number }} o
 * @returns {{ send: null | { kind: 'fix', reminder: boolean } | { kind: 'fixed' } | { kind: 'unreadable' }, state: any }}
 */
export function decide(prev, check, { now }) {
  const iso = new Date(now).toISOString();
  const state = { ...(prev || {}), checkedAt: iso };
  if (!check.ok) {
    const since = prev?.unreadable?.since ?? check.since ?? iso;
    Object.assign(state, { ok: false, error: check.error, unreadable: { since, error: check.error, emailedAt: prev?.unreadable?.emailedAt ?? null } });
    const due = !state.unreadable.emailedAt && now - Date.parse(since) >= UNREADABLE_AFTER_MS;
    return { send: due ? { kind: 'unreadable' } : null, state };
  }
  Object.assign(state, { ok: true, error: null, unreadable: null, readAt: iso, apple: check.apple, matches: check.matches, fixes: check.fixes });
  if (!check.matches) {
    const fp = fingerprint(check.fixes);
    const changed = prev?.emailed?.fingerprint !== fp;
    const due = changed || now - Date.parse(prev.emailed.at) >= REMIND_AFTER_MS;
    return { send: due ? { kind: 'fix', reminder: !changed } : null, state };
  }
  return { send: prev?.emailed ? { kind: 'fixed' } : null, state };
}

/** The state once `send` went */
export function afterSent(state, send, { now }) {
  const iso = new Date(now).toISOString();
  const next = { ...state, lastSendError: null };
  if (send.kind === 'fix') next.emailed = { fingerprint: fingerprint(state.fixes), at: iso, reminder: send.reminder };
  if (send.kind === 'fixed') next.emailed = null;
  if (send.kind === 'unreadable') next.unreadable = { ...state.unreadable, emailedAt: iso };
  return next;
}

/** The email for a decision */
export function emailFor(send, state, google) {
  if (send.kind === 'fix') return fixEmail(state.fixes, google, { reminder: send.reminder });
  if (send.kind === 'fixed') return fixedEmail(google);
  return unreadableEmail(state.unreadable);
}

/** Who a decision goes to */
export function recipientsFor(send, env) {
  if (send.kind === 'unreadable') {
    const alert = addresses(env.APPLE_HOURS_ALERT_TO);
    return alert.length ? alert : addresses(env.APPLE_HOURS_TO);
  }
  return addresses(env.APPLE_HOURS_TO);
}

/** Cloudflare Email Service, through the worker's send_email binding → { id } */
export async function sendWithBinding(env, message) {
  if (!env.EMAIL?.send) throw new Error('The hours-sync worker has no EMAIL binding to send with.');
  try {
    const r = await env.EMAIL.send({ from: FROM, ...message });
    return { id: r?.messageId || null };
  } catch (err) {
    throw new Error(`The email didn’t send: ${err?.code ? `${err.code}: ` : ''}${err?.message || err}`);
  }
}

async function readSetting(DB, key) {
  const row = await DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

async function writeState(DB, state) {
  await DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(STATE_KEY, JSON.stringify(state))
    .run();
}

/** Decide, send what's due, keep the state. dry: send nothing and keep nothing, and hand back the email */
async function settle(env, check, { now, send = sendWithBinding, dry = false }) {
  const prev = await readSetting(env.DB, STATE_KEY);
  const google = await readSetting(env.DB, 'settings:hours');
  const decision = decide(prev, check, { now });
  let state = decision.state;
  let email = null;
  let sent = null;
  if (decision.send) {
    email = emailFor(decision.send, state, google ?? { days: [] });
    const to = recipientsFor(decision.send, env);
    if (dry) {
      sent = { dry: true, to: to.length };
    } else if (!to.length) {
      state = { ...state, lastSendError: 'No one to send to: APPLE_HOURS_TO isn’t set on the hours-sync worker.' };
    } else {
      try {
        const r = await send(env, { to, subject: email.subject, html: email.html, text: email.text });
        state = afterSent(state, decision.send, { now });
        sent = { id: r.id, to: to.length };
      } catch (err) {
        state = { ...state, lastSendError: String(err?.message || err) };
      }
    }
  }
  if (!dry) await writeState(env.DB, state);
  return { check: { ok: state.ok, error: state.error ?? null, matches: state.matches ?? null, fixes: state.fixes ?? [] }, send: decision.send, sent, lastSendError: state.lastSendError ?? null, ...(dry ? { email } : {}) };
}

/**
 * POST /apple from the Action: { html } (Apple's place page) or { error } (it couldn't fetch it).
 * Never throws for a bad page; throws only when D1 does.
 */
export async function runAppleCheck(env, body, { now = Date.now(), send = sendWithBinding, dry = false } = {}) {
  const google = await readSetting(env.DB, 'settings:hours');
  let check;
  if (!google?.days?.length) {
    check = { ok: false, error: 'Google’s hours aren’t in D1 (settings:hours), so there’s nothing to compare Apple with.' };
  } else if (typeof body?.html !== 'string') {
    check = { ok: false, error: String(body?.error || 'The reader sent no page.') };
  } else {
    const read = appleHoursFromHtml(body.html, { now });
    if (!read.ok) check = { ok: false, error: read.error };
    else check = { ok: true, apple: read.hours, ...compareHours(google, read.hours, { today: localDate(now) }) };
  }
  return settle(env, check, { now, send, dry });
}

/** The worker's own morning run: when the Action has gone quiet for 3 days, say so once. */
export async function checkForSilence(env, { now = Date.now(), send = sendWithBinding } = {}) {
  const prev = await readSetting(env.DB, STATE_KEY);
  if (!prev?.checkedAt || now - Date.parse(prev.checkedAt) < STALE_AFTER_MS) return { quiet: false };
  const last = new Date(prev.checkedAt).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric' });
  const r = await settle(env, { ok: false, error: `No word from the Apple Maps reader (the GitHub Action) since ${last}.`, since: prev.checkedAt }, { now, send });
  return { quiet: true, ...r };
}

/** GET /apple: the last check, for anyone to read (Apple's and Google's hours are public) */
export async function appleStatus(env) {
  const s = await readSetting(env.DB, STATE_KEY);
  if (!s) return { checked: false };
  const { emailed, unreadable, ...rest } = s;
  return { checked: true, ...rest, emailedAt: emailed?.at ?? null, unreadableSince: unreadable?.since ?? null, unreadableEmailedAt: unreadable?.emailedAt ?? null };
}
