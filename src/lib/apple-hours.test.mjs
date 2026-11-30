import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPLE_MAPS_URL, appleHoursFromHtml, compareHours, dateText, fixEmail, fixedEmail, googleRanges, localDate, rangesText, unreadableEmail } from './apple-hours.mjs';
import { REMIND_AFTER_MS, STATE_KEY, checkForSilence, decide, runAppleCheck } from './apple-hours-run.mjs';

// ─── Apple's page as it was on Nov 29, 2026 (the parts the check reads) ─────

const APPLE_EPOCH = 978307200;
/** A Unix ms moment in Apple's clock (seconds from 2001) */
const appleClock = (ms) => ms / 1000 - APPLE_EPOCH;

const TUE_SAT = { day: ['TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'], timeRange: [{ from: 36000, to: 61200 }] };

/** Apple's place page around the given hours entries, as maps.apple.com sends it */
function applePage(entries, { name = 'Sunny & Ranney', places = 1 } = {}) {
  const place = (i) => ({
    component: [
      { type: 'COMPONENT_TYPE_BOUNDS', status: 'STATUS_SUCCESS' },
      { type: 'COMPONENT_TYPE_BUSINESS_HOURS', status: 'STATUS_SUCCESS', ttl: 900, valuesAvailable: entries.length, value: entries.map((businessHours) => ({ businessHours })) },
      { type: 'COMPONENT_TYPE_ENTITY', value: [{ entity: { type: 'BUSINESS', telephone: '+16788885140', name: [{ locale: 'en-US', stringValue: name }] } }] },
    ].filter((c) => entries !== null || c.type !== 'COMPONENT_TYPE_BUSINESS_HOURS'),
    _i: i,
  });
  const placeCache = Object.fromEntries(Array.from({ length: places }, (_, i) => [String(2723003555155403346n + BigInt(i)), place(i)]));
  const props = { initialState: { pageType: 'place', placeCache } };
  return `<!doctype html><html><head><title>Sunny &amp; Ranney - Apple Maps</title></head><body><div id="root"></div><script id="shell-props" type="application/json">${JSON.stringify(props)}</script><script defer src="/static/shell.js"></script></body></html>`;
}

const NOV29_APPLE = applePage([
  {
    weeklyHours: [TUE_SAT],
    hoursType: 'NORMAL',
    calendar: [
      { days: ['SUNDAY', 'MONDAY'], daysIndex: [0, 1], timeRanges: [], hours: [[]] },
      { days: ['TUESDAY', 'SATURDAY'], daysIndex: [2, 3, 4, 5, 6], timeRanges: [{ from: 36000, to: 61200 }] },
    ],
  },
]);

// Google's hours as the hours-sync worker kept them (settings:hours), Nov 29, 2026
const day = (d, open, close) => ({ day: d, open, close, closed: false });
const GOOGLE = {
  days: [day('Monday', '11:00', '14:00'), ...['Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => day(d, '10:00', '17:00')), day('Sunday', '11:00', '14:00')],
  holidays: [],
  note: '',
};
const SAME_AS_GOOGLE = applePage([{ hoursType: 'NORMAL', weeklyHours: [{ day: ['SUNDAY', 'MONDAY'], timeRange: [{ from: 39600, to: 50400 }] }, TUE_SAT] }]);

const NOV29 = Date.parse('2026-11-29T20:00:00-05:00');

// ─── Reading Apple's page ────────────────────────────────────────────

test("Apple's page on Nov 29: Sunday and Monday closed, Tuesday to Saturday 10am–5pm", () => {
  const r = appleHoursFromHtml(NOV29_APPLE, { now: NOV29 });
  assert.equal(r.ok, true);
  assert.equal(r.hours.name, 'Sunny & Ranney');
  assert.deepEqual(r.hours.week, { Monday: [], Tuesday: [[36000, 61200]], Wednesday: [[36000, 61200]], Thursday: [[36000, 61200]], Friday: [[36000, 61200]], Saturday: [[36000, 61200]], Sunday: [] });
  assert.deepEqual(r.hours.specials, []);
  assert.equal(r.hours.closure, null);
  assert.equal(r.hours.noHours, false);
});

test('a page Apple changed, or an error page, is never read as hours', () => {
  assert.equal(appleHoursFromHtml('<html><head><title>403 Forbidden</title></head><body>Apple</body></html>').ok, false);
  assert.equal(appleHoursFromHtml('<script id="shell-props" type="application/json">{not json</script>').ok, false);
  assert.match(appleHoursFromHtml(applePage([], { places: 0 })).error, /0 places/);
  assert.match(appleHoursFromHtml(applePage([], { places: 2 })).error, /2 places/);
});

test('a place with no hours on Apple is read as no hours, not as closed every day', () => {
  const r = appleHoursFromHtml(applePage([]));
  assert.equal(r.ok, true);
  assert.equal(r.hours.noHours, true);
});

test('special hours land on the right date whether Apple counts the day from midnight in Roswell or in UTC', () => {
  const entries = (start, end) => [
    { hoursType: 'NORMAL', weeklyHours: [TUE_SAT] },
    { hoursType: 'SPECIAL', start: String(appleClock(start)), end: String(appleClock(end)), weeklyHours: [{ day: ['THURSDAY'], timeRange: [{ from: 36000, to: 50400 }] }] },
  ];
  const local = appleHoursFromHtml(applePage(entries(Date.parse('2026-12-24T00:00:00-05:00'), Date.parse('2026-12-25T00:00:00-05:00'))));
  const utc = appleHoursFromHtml(applePage(entries(Date.parse('2026-12-24T00:00:00Z'), Date.parse('2026-12-25T00:00:00Z'))));
  for (const r of [local, utc]) assert.deepEqual(r.hours.specials, [{ date: '2026-12-24', hours: [[36000, 50400]] }]);
});

test('a special day Apple lists with no times is closed, and a run of special days is each day', () => {
  const r = appleHoursFromHtml(
    applePage([
      { hoursType: 'NORMAL', weeklyHours: [TUE_SAT] },
      { hoursType: 'SPECIAL', start: appleClock(Date.parse('2026-12-25T00:00:00-05:00')), end: appleClock(Date.parse('2026-12-27T00:00:00-05:00')), weeklyHours: [{ day: ['SATURDAY'], timeRange: [{ from: 36000, to: 54000 }] }] },
    ]),
  );
  assert.deepEqual(r.hours.specials, [
    { date: '2026-12-25', hours: [] },
    { date: '2026-12-26', hours: [[36000, 54000]] },
  ]);
});

test('a temporary closure counts only while it lasts; a permanent one always', () => {
  const closure = (start, end) => applePage([{ hoursType: 'NORMAL', weeklyHours: [TUE_SAT] }, { hoursType: 'TEMPORARY_CLOSURE', start: appleClock(start), end: appleClock(end) }]);
  assert.equal(appleHoursFromHtml(closure(NOV29 - 86400e3, NOV29 + 86400e3), { now: NOV29 }).hours.closure, 'temporary');
  assert.equal(appleHoursFromHtml(closure(NOV29 - 3 * 86400e3, NOV29 - 86400e3), { now: NOV29 }).hours.closure, null);
  assert.equal(appleHoursFromHtml(applePage([{ hoursType: 'PERMANENT_CLOSURE' }])).hours.closure, 'permanent');
});

// ─── Comparing with Google ───────────────────────────────────────────

test("Nov 29: Apple needs Monday and Sunday open 11am–2pm, and nothing else", () => {
  const apple = appleHoursFromHtml(NOV29_APPLE).hours;
  const c = compareHours(GOOGLE, apple, { today: '2026-11-29' });
  assert.equal(c.matches, false);
  assert.deepEqual(c.fixes, [
    { kind: 'day', day: 'Monday', google: [[39600, 50400]], apple: [] },
    { kind: 'day', day: 'Sunday', google: [[39600, 50400]], apple: [] },
  ]);
});

test('Apple with the same hours as Google matches', () => {
  assert.deepEqual(compareHours(GOOGLE, appleHoursFromHtml(SAME_AS_GOOGLE).hours, { today: '2026-11-29' }), { matches: true, fixes: [] });
});

test("a holiday on Google that Apple doesn't have is a change to make; one beyond Google's week isn't compared yet", () => {
  const google = { ...GOOGLE, holidays: [{ date: '2026-12-24', label: 'Thursday, December 24', closed: false, open: '10:00', close: '14:00' }] };
  const apple = appleHoursFromHtml(SAME_AS_GOOGLE).hours;
  assert.deepEqual(compareHours(google, apple, { today: '2026-12-20' }).fixes, [{ kind: 'date', date: '2026-12-24', google: [[36000, 50400]], apple: [[36000, 61200]] }]);
  assert.deepEqual(compareHours(google, apple, { today: '2026-12-10' }).fixes, []);
});

test('a holiday Google lists with the usual hours needs nothing on Apple, and a usual-week difference is listed once', () => {
  const google = { ...GOOGLE, holidays: [{ date: '2026-11-30', closed: false, open: '11:00', close: '14:00' }] };
  assert.deepEqual(compareHours(google, appleHoursFromHtml(SAME_AS_GOOGLE).hours, { today: '2026-11-29' }).fixes, []);
  const fixes = compareHours(google, appleHoursFromHtml(NOV29_APPLE).hours, { today: '2026-11-29' }).fixes;
  assert.deepEqual(fixes.map((f) => f.kind), ['day', 'day']);
});

test("special hours Apple still has that Google doesn't are a change to make", () => {
  const page = applePage([
    { hoursType: 'NORMAL', weeklyHours: [{ day: ['SUNDAY', 'MONDAY'], timeRange: [{ from: 39600, to: 50400 }] }, TUE_SAT] },
    { hoursType: 'SPECIAL', start: appleClock(Date.parse('2026-12-01T00:00:00-05:00')), end: appleClock(Date.parse('2026-12-02T00:00:00-05:00')), weeklyHours: [] },
  ]);
  assert.deepEqual(compareHours(GOOGLE, appleHoursFromHtml(page).hours, { today: '2026-11-29' }).fixes, [{ kind: 'date', date: '2026-12-01', google: [[36000, 61200]], apple: [] }]);
});

test('a closure on Apple and no hours on Apple are both changes', () => {
  const closed = appleHoursFromHtml(applePage([{ hoursType: 'NORMAL', weeklyHours: [{ day: ['SUNDAY', 'MONDAY'], timeRange: [{ from: 39600, to: 50400 }] }, TUE_SAT] }, { hoursType: 'PERMANENT_CLOSURE' }])).hours;
  assert.deepEqual(compareHours(GOOGLE, closed, { today: '2026-11-29' }).fixes, [{ kind: 'closure', closure: 'permanent' }]);
  assert.deepEqual(compareHours(GOOGLE, appleHoursFromHtml(applePage([])).hours, { today: '2026-11-29' }).fixes, [{ kind: 'noHours' }]);
});

test("Google's day and Apple's day are compared in the same terms: open all day, past midnight, split", () => {
  assert.deepEqual(googleRanges({ open: '00:00', close: '23:59', closed: false }), [[0, 86400]]);
  assert.deepEqual(googleRanges({ open: '18:00', close: '01:00', closed: false }), [[64800, 90000]]);
  assert.deepEqual(googleRanges({ closed: true }), []);
  assert.equal(rangesText([[0, 86400]]), 'Open 24 hours');
  assert.equal(rangesText([[36000, 46800], [50400, 61200]]), '10am–1pm, 2pm–5pm');
  assert.equal(rangesText([[64800, 90000]]), '6pm–1am');
  assert.equal(rangesText([]), 'Closed');
});

test('dates read the way the store says them', () => {
  assert.equal(dateText('2026-11-26'), 'Thanksgiving, Thu, Nov 26');
  assert.equal(dateText('2026-11-25'), 'Wednesday, Nov 25');
  assert.equal(localDate(Date.parse('2026-11-30T02:00:00Z')), '2026-11-29');
});

// ─── The emails ──────────────────────────────────────────────────────

const nov29Fixes = () => compareHours(GOOGLE, appleHoursFromHtml(NOV29_APPLE).hours, { today: '2026-11-29' }).fixes;

test("the Nov 29 email says exactly what to set, what Apple says now, and where", () => {
  const e = fixEmail(nov29Fixes(), GOOGLE);
  assert.equal(e.subject, 'Apple Maps has the wrong hours for Monday and Sunday');
  assert.match(e.text, /- Monday: Open 11am–2pm \(Apple Maps says closed\)/);
  assert.match(e.text, /- Sunday: Open 11am–2pm \(Apple Maps says closed\)/);
  assert.match(e.text, /Open Brands, then Locations, then Sunny & Ranney on Oak Street/);
  assert.doesNotMatch(e.text, /Special Hours/);
  assert.ok(e.html.includes('https://business.apple.com/'));
  assert.ok(e.html.includes(APPLE_MAPS_URL.replace(/&/g, '&amp;')));
  assert.match(e.html, /Apple Maps hours/);
  assert.equal(fixEmail(nov29Fixes(), GOOGLE, { reminder: true }).subject, 'Still to fix: Apple Maps has the wrong hours for Monday and Sunday');
});

test('a holiday in the email is named, and points to Special Hours', () => {
  const e = fixEmail([{ kind: 'date', date: '2026-12-24', google: [[36000, 50400]], apple: [[36000, 61200]] }], GOOGLE);
  assert.equal(e.subject, 'Apple Maps has the wrong hours for Christmas Eve');
  assert.match(e.text, /- Christmas Eve, Thu, Dec 24: Open 10am–2pm \(Apple Maps says 10am–5pm\)/);
  assert.match(e.text, /Special Hours/);
});

test('no email has an em dash, and every one has text and HTML', () => {
  const emails = [
    fixEmail(nov29Fixes(), GOOGLE),
    fixEmail([{ kind: 'closure', closure: 'temporary' }], GOOGLE),
    fixEmail([{ kind: 'noHours' }], GOOGLE),
    fixedEmail(GOOGLE),
    unreadableEmail({ since: '2026-11-27T11:20:00Z', error: 'Apple Maps answered 403.' }),
  ];
  for (const e of emails) {
    assert.ok(e.subject && e.html.startsWith('<!doctype html>') && e.text.length > 40);
    for (const s of [e.subject, e.text, e.html]) assert.ok(!s.includes('\u2014'), `em dash in: ${e.subject}`);
  }
  assert.equal(emails[1].subject, 'Apple Maps says Sunny & Ranney is temporarily closed');
  assert.match(emails[3].text, /Tue–Sat, 10am–5pm/);
});

// ─── Deciding what to send ───────────────────────────────────────────

const DAY_MS = 86400e3;
const mismatch = (fixes = nov29Fixes()) => ({ ok: true, apple: {}, matches: false, fixes });
const match = { ok: true, apple: {}, matches: true, fixes: [] };
const unreadable = { ok: false, error: 'Apple Maps answered 403.' };
const sent = (d, now) => ({ ...d.state, emailed: d.send?.kind === 'fix' ? { fingerprint: JSON.stringify(d.state.fixes), at: new Date(now).toISOString() } : d.send?.kind === 'fixed' ? null : d.state.emailed });

test('a new mismatch is emailed at once, the same one again only after 3 days, a different one at once', () => {
  const d1 = decide(null, mismatch(), { now: NOV29 });
  assert.deepEqual(d1.send, { kind: 'fix', reminder: false });
  const s1 = sent(d1, NOV29);
  assert.equal(decide(s1, mismatch(), { now: NOV29 + DAY_MS }).send, null);
  assert.equal(decide(s1, mismatch(), { now: NOV29 + 2 * DAY_MS }).send, null);
  assert.deepEqual(decide(s1, mismatch(), { now: NOV29 + REMIND_AFTER_MS }).send, { kind: 'fix', reminder: true });
  assert.deepEqual(decide(s1, mismatch(nov29Fixes().slice(1)), { now: NOV29 + DAY_MS }).send, { kind: 'fix', reminder: false });
});

test('a match after a mismatch email says so once; a match nobody was told about sends nothing', () => {
  const s1 = sent(decide(null, mismatch(), { now: NOV29 }), NOV29);
  const d2 = decide(s1, match, { now: NOV29 + DAY_MS });
  assert.deepEqual(d2.send, { kind: 'fixed' });
  assert.equal(decide(sent(d2, NOV29 + DAY_MS), match, { now: NOV29 + 2 * DAY_MS }).send, null);
  assert.equal(decide(null, match, { now: NOV29 }).send, null);
});

test("Apple's page unreadable: nothing the first two mornings, one alert the third, none after, and a good read clears it", () => {
  let s = null;
  const sends = [];
  for (let i = 0; i < 5; i++) {
    const d = decide(s, unreadable, { now: NOV29 + i * DAY_MS });
    sends.push(d.send?.kind ?? null);
    s = d.send ? { ...d.state, unreadable: { ...d.state.unreadable, emailedAt: new Date(NOV29 + i * DAY_MS).toISOString() } } : d.state;
  }
  assert.deepEqual(sends, [null, null, 'unreadable', null, null]);
  const ok = decide(s, match, { now: NOV29 + 5 * DAY_MS });
  assert.equal(ok.state.unreadable, null);
  assert.equal(ok.state.ok, true);
});

// ─── The worker's run, with D1 and the email binding stood in ────────

function fakeEnv({ google = GOOGLE, state = null, to = 'store@example.com' } = {}) {
  const rows = new Map();
  if (google) rows.set('settings:hours', JSON.stringify(google));
  if (state) rows.set(STATE_KEY, JSON.stringify(state));
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              return rows.has(args[0]) ? { value: rows.get(args[0]) } : null;
            },
            async run() {
              assert.match(sql, /INSERT INTO settings/);
              rows.set(args[0], args[1]);
              return { success: true };
            },
          };
        },
      };
    },
  };
  return { env: { DB, APPLE_HOURS_TO: to }, rows, state: () => JSON.parse(rows.get(STATE_KEY) ?? 'null') };
}

test("the worker's run on Nov 29: one email to APPLE_HOURS_TO with Monday and Sunday, kept as sent", async () => {
  const { env, state } = fakeEnv();
  const mails = [];
  const r = await runAppleCheck(env, { html: NOV29_APPLE }, { now: NOV29, send: async (_env, m) => (mails.push(m), { id: 'm1' }) });
  assert.equal(r.check.ok, true);
  assert.equal(r.check.fixes.length, 2);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, ['store@example.com']);
  assert.equal(mails[0].subject, 'Apple Maps has the wrong hours for Monday and Sunday');
  assert.ok(state().emailed.at);
  const again = await runAppleCheck(env, { html: NOV29_APPLE }, { now: NOV29 + DAY_MS, send: async (_env, m) => (mails.push(m), { id: 'm2' }) });
  assert.equal(again.send, null);
  assert.equal(mails.length, 1);
});

test('a send that fails is not marked sent, so the next morning tries again', async () => {
  const { env, state } = fakeEnv();
  const r = await runAppleCheck(env, { html: NOV29_APPLE }, { now: NOV29, send: async () => { throw new Error('The email didn’t send: E_RATE'); } });
  assert.match(r.lastSendError, /E_RATE/);
  assert.equal(state().emailed, undefined);
  const mails = [];
  await runAppleCheck(env, { html: NOV29_APPLE }, { now: NOV29 + DAY_MS, send: async (_e, m) => (mails.push(m), { id: 'm' }) });
  assert.equal(mails.length, 1);
  assert.equal(state().lastSendError, null);
});

test('with no one to send to, nothing goes and the state says why', async () => {
  const { env, state } = fakeEnv({ to: '' });
  const r = await runAppleCheck(env, { html: NOV29_APPLE }, { now: NOV29, send: async () => assert.fail('sent') });
  assert.match(r.lastSendError, /APPLE_HOURS_TO/);
  assert.equal(state().emailed, undefined);
});

test('a dry run sends nothing, keeps nothing, and hands back the email', async () => {
  const { env, rows } = fakeEnv();
  const r = await runAppleCheck(env, { html: NOV29_APPLE }, { now: NOV29, dry: true, send: async () => assert.fail('sent') });
  assert.equal(r.email.subject, 'Apple Maps has the wrong hours for Monday and Sunday');
  assert.equal(rows.has(STATE_KEY), false);
});

test("no Google hours in D1, or the reader's error, is a check that couldn't compare, never a mismatch", async () => {
  const a = await runAppleCheck(fakeEnv({ google: null }).env, { html: NOV29_APPLE }, { now: NOV29, send: async () => assert.fail('sent') });
  assert.equal(a.check.ok, false);
  assert.match(a.check.error, /Google/);
  const b = await runAppleCheck(fakeEnv().env, { error: 'Apple Maps answered 403.' }, { now: NOV29, send: async () => assert.fail('sent') });
  assert.equal(b.check.ok, false);
  assert.equal(b.check.error, 'Apple Maps answered 403.');
});

test('when the Action goes quiet for 3 days, the worker says so once', async () => {
  const { env } = fakeEnv({ state: { checkedAt: new Date(NOV29).toISOString(), ok: true } });
  const mails = [];
  const send = async (_e, m) => (mails.push(m), { id: 'x' });
  assert.equal((await checkForSilence(env, { now: NOV29 + 2 * DAY_MS, send })).quiet, false);
  const r = await checkForSilence(env, { now: NOV29 + 3 * DAY_MS, send });
  assert.equal(r.quiet, true);
  assert.equal(mails.length, 1);
  assert.match(mails[0].text, /No word from the Apple Maps reader/);
  await checkForSilence(env, { now: NOV29 + 6 * DAY_MS, send });
  assert.equal(mails.length, 1);
});
