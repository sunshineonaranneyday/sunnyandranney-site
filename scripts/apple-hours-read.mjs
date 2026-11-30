#!/usr/bin/env node
/**
 * Reads the store's Apple Maps page and hands it to the hours-sync worker, which compares Apple's
 * hours with Google's and emails what to change (src/lib/apple-hours-run.mjs). The Apple Maps hours
 * GitHub Action runs it every morning, because maps.apple.com answers Cloudflare's workers with a 403.
 *
 *   node scripts/apple-hours-read.mjs            reads Apple Maps and prints what it shows (sends nothing)
 *   node scripts/apple-hours-read.mjs --post     and posts the page to the worker's POST /apple
 *   node scripts/apple-hours-read.mjs --dry      posts with ?dry=1: the worker answers with the email it
 *                                                would send, and sends and keeps nothing
 *
 * --post and --dry need APPLE_HOURS_SECRET (the worker's secret of the same name). HOURS_SYNC_URL
 * points at another copy of the worker. A page that can't be read is posted as { error }, so the
 * worker counts the morning; the script still fails, so the Action's run shows red.
 */

import { APPLE_MAPS_URL, appleHoursFromHtml, rangesText } from '../src/lib/apple-hours.mjs';

const WORKER = (process.env.HOURS_SYNC_URL || 'https://hours-sync.soard.workers.dev').replace(/\/$/, '');
const post = process.argv.includes('--post') || process.argv.includes('--dry');
const dry = process.argv.includes('--dry');
// Apple's page is drawn for a browser; it sends the place data in the page to one that looks like Safari
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

async function readApple() {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(APPLE_MAPS_URL, { headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`Apple Maps answered ${res.status}.`);
      const html = await res.text();
      const read = appleHoursFromHtml(html);
      if (!read.ok) throw new Error(read.error);
      return { html, read };
    } catch (err) {
      if (attempt >= 3) return { error: String(err?.message || err) };
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
}

const got = await readApple();
if (got.read) {
  const h = got.read.hours;
  console.log(`Apple Maps, ${h.name || 'the place'}${h.closure ? ` (${h.closure} closure)` : ''}${h.noHours ? ' (no hours)' : ''}:`);
  for (const [day, ranges] of Object.entries(h.week)) console.log(`  ${day.padEnd(10)} ${rangesText(ranges)}`);
  for (const s of h.specials) console.log(`  ${s.date} ${rangesText(s.hours)} (special)`);
} else {
  console.error(`Couldn't read Apple Maps: ${got.error}`);
}

if (post) {
  const secret = process.env.APPLE_HOURS_SECRET;
  if (!secret) {
    console.error('APPLE_HOURS_SECRET isn’t set, so nothing was posted.');
    process.exit(1);
  }
  const res = await fetch(`${WORKER}/apple${dry ? '?dry=1' : ''}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-apple-hours-secret': secret },
    body: JSON.stringify(got.read ? { html: got.html } : { error: got.error }),
    signal: AbortSignal.timeout(30000),
  });
  const answer = await res.text();
  if (!res.ok) {
    console.error(`The hours-sync worker answered ${res.status}: ${answer.slice(0, 300)}`);
    process.exit(1);
  }
  const r = JSON.parse(answer);
  console.log(r.check.ok ? (r.check.matches ? 'Apple Maps matches Google.' : `Apple Maps needs ${r.check.fixes.length} change${r.check.fixes.length === 1 ? '' : 's'}.`) : `The worker couldn't compare: ${r.check.error}`);
  if (r.send) console.log(`Email: ${r.send.kind}${dry ? ' (dry run, not sent)' : r.sent ? ' sent' : ' not sent'}${r.lastSendError ? `: ${r.lastSendError}` : ''}`);
  if (dry && r.email) console.log(`\nSubject: ${r.email.subject}\n\n${r.email.text}`);
  if (r.lastSendError) process.exit(1);
}

if (!got.read) process.exit(1);
