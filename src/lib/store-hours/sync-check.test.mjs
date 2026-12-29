import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOAD_ERROR_MESSAGE,
  appleCheckedAt,
  buildHoursSyncCheck,
  loadHoursSyncCheckFromDb,
  normalizeTimestamp,
  parseSyncRow,
  readAppleLastCheckedAtFromDb,
  readAppleWorkflowRunStatusImpl,
  readBuiltWebsiteHoursImpl,
  triggerLiveAppleRefreshImpl,
  triggerLiveGoogleRefreshImpl,
  validateWebsiteRebuild,
} from './sync-check.mjs';

const STANDARD_ADMIN = {
  set: true,
  set_at: '2026-12-27T10:00:00.000Z',
  regular: [
    { day: 0, closed: false, open: '11:00', close: '14:00' },
    { day: 1, closed: true, open: '11:00', close: '14:00' },
    { day: 2, closed: false, open: '10:00', close: '17:00' },
    { day: 3, closed: false, open: '10:00', close: '17:00' },
    { day: 4, closed: false, open: '10:00', close: '17:00' },
    { day: 5, closed: false, open: '10:00', close: '17:00' },
    { day: 6, closed: false, open: '10:00', close: '17:00' },
  ],
  holidays: [],
};

const MATCHING_GOOGLE = {
  days: [
    { day: 'Monday', open: '00:00', close: '00:00', closed: true },
    { day: 'Tuesday', open: '10:00', close: '17:00', closed: false },
    { day: 'Wednesday', open: '10:00', close: '17:00', closed: false },
    { day: 'Thursday', open: '10:00', close: '17:00', closed: false },
    { day: 'Friday', open: '10:00', close: '17:00', closed: false },
    { day: 'Saturday', open: '10:00', close: '17:00', closed: false },
    { day: 'Sunday', open: '11:00', close: '14:00', closed: false },
  ],
  holidays: [],
};

const MATCHING_APPLE = {
  ok: true,
  checkedAt: '2026-12-27T11:05:00.000Z',
  readAt: '2026-12-27T11:05:00.000Z',
  apple: {
    name: 'Sunny & Ranney',
    week: {
      Monday: [],
      Tuesday: [[36000, 61200]],
      Wednesday: [[36000, 61200]],
      Thursday: [[36000, 61200]],
      Friday: [[36000, 61200]],
      Saturday: [[36000, 61200]],
      Sunday: [[39600, 50400]],
    },
    specials: [],
    closure: null,
    noHours: false,
  },
};

const NOW_MS = Date.parse('2026-12-27T18:00:00.000Z');
const okRow = (data, updatedAt = '2026-12-27T11:00:00.000Z') => ({ kind: 'ok', data, updatedAt });
const missingRow = () => ({ kind: 'missing', data: null, updatedAt: null });

test('normalizes SQLite UTC timestamps and ISO strings cleanly', () => {
  assert.equal(normalizeTimestamp('2026-12-27 14:30:00'), '2026-12-27T14:30:00Z');
  assert.equal(normalizeTimestamp('2026-12-27T14:30:00.000Z'), '2026-12-27T14:30:00.000Z');
  assert.equal(normalizeTimestamp('not-a-date'), null);
  assert.equal(normalizeTimestamp(null), null);
});

test('reports all in sync when Google & weekly email and Apple Maps match Admin', () => {
  const result = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN, google: { synced: true, synced_at: '2026-12-27T10:00:00.000Z' }, apple: { synced: true, marked_at: '2026-12-27T10:00:00.000Z' } },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(result.allSynced, true);
  assert.equal(result.outOfSyncCount, 0);
  assert.equal(result.failedCount, 0);
  assert.equal(result.staleCount, 0);
  assert.equal(result.pendingCount, 0);
  assert.equal(result.sources[0].id, 'google_email');
  assert.equal(result.sources[0].label, 'Google & weekly email');
  assert.equal(result.sources[0].status, 'synced');
  assert.equal(result.sources[1].status, 'synced');
});

test('pinpoints exact weekday and upcoming-week holiday mismatches with consistent casing', () => {
  const adminWithHolidays = {
    ...STANDARD_ADMIN,
    holidays: [
      { date: '2027-01-01', label: "New Year's Day", closed: true, open: '10:00', close: '17:00' },
      { date: '2027-07-04', label: 'Independence Day', closed: true, open: '10:00', close: '17:00' },
    ],
  };

  const googleDifferent = {
    ...MATCHING_GOOGLE,
    days: MATCHING_GOOGLE.days.map((d) => (d.day === 'Monday' ? { ...d, closed: false, open: '11:00', close: '14:00' } : d)),
    holidays: [],
  };

  const appleDifferent = {
    ...MATCHING_APPLE,
    apple: {
      ...MATCHING_APPLE.apple,
      week: { ...MATCHING_APPLE.apple.week, Sunday: [] },
    },
  };

  const result = buildHoursSyncCheck(
    { settings: adminWithHolidays, google: { synced: false }, apple: { synced: false } },
    okRow(googleDifferent, '2026-12-27T11:00:00.000Z'),
    okRow(appleDifferent, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(result.allSynced, false);
  assert.equal(result.outOfSyncCount, 2);
  assert.deepEqual(result.sources[0].diffs, [
    'Monday: shows 11am–2pm (Admin has Closed)',
    "New Year's Day, Fri, Jan 1: shows 10am–5pm (Admin has Closed)",
  ]);
  assert.deepEqual(result.sources[1].diffs, [
    'Sunday: shows Closed (Admin has 11am–2pm)',
    "New Year's Day, Fri, Jan 1: shows 10am–5pm (Admin has Closed)",
  ]);
});

test('marks Google and Apple as pending (not out of sync) after a save/push newer than the morning snapshot', () => {
  const updatedAdmin = {
    ...STANDARD_ADMIN,
    set_at: '2026-12-27T17:30:00.000Z',
    regular: STANDARD_ADMIN.regular.map((d) => (d.day === 1 ? { ...d, closed: false, open: '11:00', close: '14:00' } : d)),
  };

  // Right after saving & pushing to Google, before marking Apple updated
  const afterGooglePush = buildHoursSyncCheck(
    {
      settings: updatedAdmin,
      google: { synced: true, synced_at: '2026-12-27T17:30:05.000Z' },
      apple: { synced: false, marked_at: '2026-12-26T12:00:00.000Z' },
    },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(afterGooglePush.sources[0].status, 'pending');
  assert.match(afterGooglePush.sources[0].note ?? '', /Sent to Google/);
  assert.equal(afterGooglePush.sources[1].status, 'out_of_sync');
  assert.equal(afterGooglePush.outOfSyncCount, 1);
  assert.equal(afterGooglePush.pendingCount, 1);

  // After also clicking "I updated Apple"
  const afterAppleMarked = buildHoursSyncCheck(
    {
      settings: updatedAdmin,
      google: { synced: true, synced_at: '2026-12-27T17:30:05.000Z' },
      apple: { synced: true, marked_at: '2026-12-27T17:35:00.000Z' },
    },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(afterAppleMarked.sources[0].status, 'pending');
  assert.equal(afterAppleMarked.sources[1].status, 'pending');
  assert.equal(
    afterAppleMarked.sources[1].note,
    'Marked updated in Apple Business. Click Check Apple now or wait for the morning check.',
  );
  assert.equal(afterAppleMarked.outOfSyncCount, 0);
  assert.equal(afterAppleMarked.pendingCount, 2);
  assert.equal(afterAppleMarked.allSynced, false);
});

test('marks snapshots older than 3 days as stale and never counts them as allSynced', () => {
  const oldGoogleAt = '2026-12-23T11:00:00.000Z';
  const oldApple = {
    ...MATCHING_APPLE,
    checkedAt: '2026-12-23T11:05:00.000Z',
    readAt: '2026-12-23T11:05:00.000Z',
  };

  const result = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, oldGoogleAt),
    okRow(oldApple, '2026-12-23T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(result.allSynced, false);
  assert.equal(result.staleCount, 2);
  assert.equal(result.sources[0].status, 'stale');
  assert.equal(result.sources[0].checkedAt, oldGoogleAt);
  assert.equal(result.sources[1].status, 'stale');
});

test('caps Google holiday comparison at the snapshot local date plus 6 days', () => {
  // Snapshot taken yesterday (2026-12-26 Eastern), so Google only covered through 2027-01-01 (2026-12-26 + 6).
  // Today is 2026-12-27, so today + 6 is 2027-01-02 (outside yesterday's Google snapshot window).
  const adminWithFutureHoliday = {
    ...STANDARD_ADMIN,
    holidays: [
      { date: '2027-01-02', label: 'Day After New Year', closed: true, open: '10:00', close: '17:00' },
    ],
  };

  const result = buildHoursSyncCheck(
    { settings: adminWithFutureHoliday },
    okRow(MATCHING_GOOGLE, '2026-12-26T14:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: Date.parse('2026-12-27T07:00:00.000Z') },
  );

  assert.equal(result.sources[0].status, 'synced');
  assert.deepEqual(result.sources[0].diffs, []);
  // Apple still compares today + 6 (2027-01-02)
  assert.equal(result.sources[1].status, 'out_of_sync');
  assert.deepEqual(result.sources[1].diffs, ['Saturday, Jan 2: shows 10am–5pm (Admin has Closed)']);
});

test('skips comparison when Admin hours have not been saved yet (set: false)', () => {
  const unsavedAdmin = { ...STANDARD_ADMIN, set: false, set_at: null };
  const googleDifferent = {
    ...MATCHING_GOOGLE,
    days: MATCHING_GOOGLE.days.map((d) => (d.day === 'Monday' ? { ...d, closed: false, open: '11:00', close: '14:00' } : d)),
  };

  const result = buildHoursSyncCheck(
    { settings: unsavedAdmin },
    okRow(googleDifferent, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(result.awaitingInitialSave, true);
  assert.equal(result.allSynced, false);
  assert.equal(result.outOfSyncCount, 0);
  assert.equal(result.sources[0].status, 'uncompared');
  assert.ok(result.sources[0].summary);
  assert.equal(result.sources[1].status, 'uncompared');
  assert.ok(result.sources[1].summary);
});

test('handles Apple closures, Apple noHours, and special dates present only on Google or Apple', () => {
  const googleExtraHoliday = {
    ...MATCHING_GOOGLE,
    holidays: [{ date: '2026-12-31', label: "New Year's Eve", closed: false, open: '10:00', close: '14:00' }],
  };
  const appleTemporaryClosure = {
    ...MATCHING_APPLE,
    apple: {
      ...MATCHING_APPLE.apple,
      closure: 'temporary',
      noHours: true,
      specials: [{ date: '2027-01-01', hours: [] }],
    },
  };

  const result = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(googleExtraHoliday, '2026-12-27T11:00:00.000Z'),
    okRow(appleTemporaryClosure, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.deepEqual(result.sources[0].diffs, [
    "New Year's Eve, Thu, Dec 31: shows 10am–2pm (Admin has 10am–5pm)",
  ]);
  assert.deepEqual(result.sources[1].diffs, [
    'Apple Maps says the store is temporarily closed.',
    'Apple Maps shows no store hours.',
    "New Year's Day, Fri, Jan 1: shows Closed (Admin has 10am–5pm)",
  ]);

  const applePermanent = {
    ...MATCHING_APPLE,
    apple: { ...MATCHING_APPLE.apple, closure: 'permanent' },
  };
  const permResult = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(applePermanent, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );
  assert.deepEqual(permResult.sources[1].diffs, ['Apple Maps says the store is permanently closed.']);
});

test('failed Apple check uses checkedAt for the attempt, preserves older readAt, and hides internal error text', () => {
  const failedApple = {
    ok: false,
    checkedAt: '2026-12-27T11:05:00.000Z',
    readAt: '2026-12-24T11:05:00.000Z',
    apple: MATCHING_APPLE.apple,
    error: 'Apple Maps sent a page without its place data (no shell-props JSON).',
  };

  const result = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    missingRow(),
    okRow(failedApple, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );

  assert.equal(result.sources[0].status, 'unknown');
  assert.equal(result.sources[0].note, 'Google hours have not been read yet.');
  assert.equal(result.sources[1].status, 'error');
  assert.equal(result.sources[1].checkedAt, '2026-12-27T11:05:00.000Z');
  assert.equal(result.sources[1].lastReadAt, '2026-12-24T11:05:00.000Z');
  assert.equal(result.failedCount, 1);
  assert.equal(result.sources[1].note, 'We could not read Apple Maps on the last check. Click Check Apple now to try again.');
  assert.doesNotMatch(result.sources[1].note ?? '', /shell-props|D1/i);
});

test('loadHoursSyncCheckFromDb distinguishes missing rows, corrupt JSON, and D1 failures with logging', async () => {
  const errors = [];
  const warns = [];
  const log = {
    error: (...args) => errors.push(args.join(' ')),
    warn: (...args) => warns.push(args.join(' ')),
  };

  // Corrupt JSON becomes status 'error', not 'unknown'
  const corruptDb = {
    prepare: () => ({
      all: async () => ({
        results: [
          { key: 'settings:hours', value: '{not valid json', updated_at: '2026-12-27 11:00:00' },
          {
            key: 'settings:apple-hours',
            value: JSON.stringify({ ok: false, checkedAt: '2026-12-27T11:05:00.000Z', error: 'no shell-props JSON' }),
            updated_at: '2026-12-27 11:05:00',
          },
        ],
      }),
    }),
  };

  const corruptRes = await loadHoursSyncCheckFromDb(corruptDb, { settings: STANDARD_ADMIN }, '2026-12-27', {
    now: NOW_MS,
    log,
  });
  assert.equal(corruptRes.loadError, null);
  assert.equal(corruptRes.sources[0].status, 'error');
  assert.equal(corruptRes.sources[1].status, 'error');
  assert.equal(corruptRes.failedCount, 2);
  assert.ok(errors.some((m) => m.includes('Corrupt JSON')));
  assert.ok(warns.some((m) => m.includes('no shell-props JSON')));

  // Missing DB returns explicit loadError instead of silent null
  const noDbRes = await loadHoursSyncCheckFromDb(undefined, { settings: STANDARD_ADMIN }, '2026-12-27', {
    now: NOW_MS,
    log,
  });
  assert.equal(noDbRes.loadError, LOAD_ERROR_MESSAGE);
  assert.equal(noDbRes.failedCount, 1);

  // Thrown D1 query returns explicit loadError and logs
  const brokenDb = {
    prepare: () => ({
      all: async () => {
        throw new Error('D1_ERROR: database unavailable');
      },
    }),
  };
  const brokenRes = await loadHoursSyncCheckFromDb(brokenDb, { settings: STANDARD_ADMIN }, '2026-12-27', {
    now: NOW_MS,
    log,
  });
  assert.equal(brokenRes.loadError, LOAD_ERROR_MESSAGE);
  assert.equal(brokenRes.failedCount, 1);
  assert.equal(parseSyncRow(undefined).kind, 'missing');
  assert.equal(parseSyncRow({ value: '[]', updated_at: '2026-12-27 11:00:00' }).kind, 'corrupt');
});

test('compares built static website hours, allows rebuild when Google matches, and tracks queued rebuilds', () => {
  const oldBuiltWebsite = {
    days: MATCHING_GOOGLE.days.map((d) =>
      d.day === 'Monday' ? { ...d, closed: false, open: '11:00', close: '14:00' } : d,
    ),
    holidays: [],
    builtAt: '2026-12-20T08:00:00.000Z',
  };

  // Old static build matching Admin is NEVER flagged stale just for age
  const matchingOldBuild = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow({ ...MATCHING_GOOGLE, builtAt: '2026-12-10T08:00:00.000Z' }, '2026-12-10T08:00:00.000Z'),
    },
  );
  assert.equal(matchingOldBuild.allSynced, true);
  assert.equal(matchingOldBuild.sources[1].id, 'website');
  assert.equal(matchingOldBuild.sources[1].status, 'synced');

  // Out-of-sync website while Google ALREADY matches Admin -> canRebuild: true
  const needsRebuild = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow(oldBuiltWebsite, oldBuiltWebsite.builtAt),
    },
  );
  assert.equal(needsRebuild.outOfSyncCount, 1);
  assert.equal(needsRebuild.sources[1].status, 'out_of_sync');
  assert.equal(needsRebuild.sources[1].canRebuild, true);
  assert.deepEqual(needsRebuild.sources[1].diffs, ['Monday: shows 11am–2pm (Admin has Closed)']);

  // Once a rebuild is queued after builtAt (within 60m) -> status: pending, excluded from outOfSyncCount
  const rebuildQueued = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow(oldBuiltWebsite, oldBuiltWebsite.builtAt),
      rebuildRow: okRow({ queuedAt: '2026-12-27T17:50:00.000Z', willDeployAt: '2026-12-27T18:05:00.000Z' }, '2026-12-27T17:50:00.000Z'),
    },
  );
  assert.equal(rebuildQueued.outOfSyncCount, 0);
  assert.equal(rebuildQueued.pendingCount, 1);
  assert.equal(rebuildQueued.sources[1].status, 'pending');
  assert.equal(rebuildQueued.sources[1].pendingKind, 'rebuild_queued');
  assert.equal(rebuildQueued.sources[1].willDeployAt, '2026-12-27T18:05:00.000Z');
  assert.match(rebuildQueued.sources[1].note ?? '', /Website rebuild queued/);

  // Out-of-sync website when Google is ALSO out of sync -> canRebuild: false
  const googleAlsoBehind = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(oldBuiltWebsite, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow(oldBuiltWebsite, oldBuiltWebsite.builtAt),
    },
  );
  assert.equal(googleAlsoBehind.sources[1].status, 'out_of_sync');
  assert.equal(googleAlsoBehind.sources[1].canRebuild, false);
  assert.match(googleAlsoBehind.sources[1].note ?? '', /pulls from Google on rebuild/);

  // Website built 8 days ago MUST still flag upcoming (and today's) holidays in [today, today+6]
  const adminWithUpcomingHoliday = {
    ...STANDARD_ADMIN,
    holidays: [{ date: '2027-01-01', label: "New Year's Day", closed: true, open: '10:00', close: '17:00' }],
  };
  const googleWithHoliday = {
    ...MATCHING_GOOGLE,
    holidays: [{ date: '2027-01-01', label: "New Year's Day", closed: true, open: '00:00', close: '00:00' }],
  };
  const oldBuildMissingHoliday = { ...MATCHING_GOOGLE, holidays: [], builtAt: '2026-12-19T08:00:00.000Z' };
  const holidayCheck = buildHoursSyncCheck(
    { settings: adminWithUpcomingHoliday },
    okRow(googleWithHoliday, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow(oldBuildMissingHoliday, oldBuildMissingHoliday.builtAt),
    },
  );
  assert.equal(holidayCheck.sources[1].status, 'out_of_sync');
  assert.equal(holidayCheck.sources[1].canRebuild, true);
  assert.deepEqual(holidayCheck.sources[1].diffs, ["New Year's Day, Fri, Jan 1: shows 10am–5pm (Admin has Closed)"]);

  // Yesterday's Google snapshot missing today+6 cannot enable Rebuild website even if Google passed its capped window
  const adminHolidayDay6 = {
    ...STANDARD_ADMIN,
    holidays: [{ date: '2027-01-02', label: 'Day After New Year', closed: true, open: '10:00', close: '17:00' }],
  };
  const cappedGoogle = buildHoursSyncCheck(
    { settings: adminHolidayDay6 },
    okRow(MATCHING_GOOGLE, '2026-12-26T14:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: Date.parse('2026-12-27T07:00:00.000Z'),
      websiteRow: okRow({ ...MATCHING_GOOGLE, builtAt: '2026-12-26T08:00:00.000Z' }, '2026-12-26T08:00:00.000Z'),
    },
  );
  assert.equal(cappedGoogle.sources[0].status, 'synced');
  assert.equal(cappedGoogle.sources[1].status, 'out_of_sync');
  assert.equal(cappedGoogle.sources[1].canRebuild, false);

  // Expired (>60m) or superseded (queuedAt <= builtAt) rebuildRow falls back to out_of_sync
  const expiredRebuild = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow(oldBuiltWebsite, oldBuiltWebsite.builtAt),
      rebuildRow: okRow({ queuedAt: '2026-12-27T16:30:00.000Z' }, '2026-12-27T16:30:00.000Z'),
    },
  );
  assert.equal(expiredRebuild.sources[1].status, 'out_of_sync');

  const supersededRebuild = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: NOW_MS,
      websiteRow: okRow({ ...oldBuiltWebsite, builtAt: '2026-12-27T17:55:00.000Z' }, '2026-12-27T17:55:00.000Z'),
      rebuildRow: okRow({ queuedAt: '2026-12-27T17:50:00.000Z' }, '2026-12-27T17:50:00.000Z'),
    },
  );
  assert.equal(supersededRebuild.sources[1].status, 'out_of_sync');

  // Missing, corrupt, or empty websiteRow handled cleanly
  const missingSite = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS, websiteRow: missingRow() },
  );
  assert.equal(missingSite.sources[1].status, 'unknown');

  const corruptSite = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS, websiteRow: { kind: 'corrupt', data: null, updatedAt: null } },
  );
  assert.equal(corruptSite.sources[1].status, 'error');

  const emptyDaysSite = buildHoursSyncCheck(
    { settings: STANDARD_ADMIN },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS, websiteRow: okRow({ days: [], holidays: [], builtAt: '2026-12-27T08:00:00.000Z' }) },
  );
  assert.equal(emptyDaysSite.sources[1].status, 'error');
});

test('keeps Google pending during GBP propagation grace window and prevents unrelated saves from masking drift', () => {
  const updatedAdmin = {
    ...STANDARD_ADMIN,
    set_at: '2026-12-27T17:50:00.000Z',
    regular: STANDARD_ADMIN.regular.map((d) => (d.day === 1 ? { ...d, closed: false, open: '11:00', close: '14:00' } : d)),
  };

  // Check Google now ran 2 minutes after push (snapshotMs > googlePushMs), still within 30m propagation window
  const duringPropagation = buildHoursSyncCheck(
    {
      settings: updatedAdmin,
      google: { synced: true, synced_at: '2026-12-27T17:50:05.000Z' },
      apple: { synced: true, marked_at: '2026-12-27T17:51:00.000Z' },
    },
    okRow(MATCHING_GOOGLE, '2026-12-27T17:52:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: Date.parse('2026-12-27T17:52:30.000Z'),
      websiteRow: okRow({ ...MATCHING_GOOGLE, builtAt: '2026-12-27T08:00:00.000Z' }, '2026-12-27T08:00:00.000Z'),
    },
  );
  assert.equal(duringPropagation.sources[0].status, 'pending');
  assert.match(duringPropagation.sources[0].note ?? '', /30 minutes/);
  assert.equal(duringPropagation.sources[1].status, 'pending');
  assert.equal(duringPropagation.sources[1].pendingKind, 'waiting_on_google');
  assert.equal(duringPropagation.outOfSyncCount, 0);

  // Push at 17:50, reading at 17:52, now at 18:30 (>30m later with NO new check):
  // MUST stay pending (not falsely flip to out_of_sync) and prompt to click Check Google now!
  const afterWindowNoNewCheck = buildHoursSyncCheck(
    {
      settings: updatedAdmin,
      google: { synced: true, synced_at: '2026-12-27T17:50:00.000Z' },
      apple: { synced: true, marked_at: '2026-12-27T17:51:00.000Z' },
    },
    okRow(MATCHING_GOOGLE, '2026-12-27T17:52:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    {
      now: Date.parse('2026-12-27T18:30:00.000Z'),
      websiteRow: okRow({ ...MATCHING_GOOGLE, builtAt: '2026-12-27T08:00:00.000Z' }, '2026-12-27T08:00:00.000Z'),
    },
  );
  assert.equal(afterWindowNoNewCheck.sources[0].status, 'pending');
  assert.match(afterWindowNoNewCheck.sources[0].note ?? '', /Check Google now/);
  assert.equal(afterWindowNoNewCheck.outOfSyncCount, 0);

  // Reading taken AFTER the 30m window (at 18:25) still showing old hours -> genuine out_of_sync!
  const afterWindowNewCheck = buildHoursSyncCheck(
    {
      settings: updatedAdmin,
      google: { synced: true, synced_at: '2026-12-27T17:50:00.000Z' },
      apple: { synced: true, marked_at: '2026-12-27T17:51:00.000Z' },
    },
    okRow(MATCHING_GOOGLE, '2026-12-27T18:25:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: Date.parse('2026-12-27T18:30:00.000Z') },
  );
  assert.equal(afterWindowNewCheck.sources[0].status, 'out_of_sync');

  // Unrelated save (newer set_at) with OLD synced_at / marked_at MUST NOT mask real Google or Apple drift
  const unrelatedSave = buildHoursSyncCheck(
    {
      settings: { ...updatedAdmin, set_at: '2026-12-27T17:55:00.000Z' },
      google: { synced: true, synced_at: '2026-12-26T12:00:00.000Z' },
      apple: { synced: true, marked_at: '2026-12-26T12:00:00.000Z' },
    },
    okRow(MATCHING_GOOGLE, '2026-12-27T11:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: NOW_MS },
  );
  assert.equal(unrelatedSave.sources[0].status, 'out_of_sync');
  assert.equal(unrelatedSave.sources[1].status, 'out_of_sync');
  assert.equal(unrelatedSave.outOfSyncCount, 2);
});

test('readBuiltWebsiteHoursImpl, triggerLiveGoogleRefreshImpl, websiteRowPromise, and validateWebsiteRebuild handle every edge case', async () => {
  const quietLog = { error: () => {}, warn: () => {} };

  // readBuiltWebsiteHoursImpl: 404 -> missing; 500, bad JSON, thrown fetch, thrown text() -> corrupt (never rejects)
  const r404 = await readBuiltWebsiteHoursImpl(
    { ASSETS: { fetch: async () => new Response('not found', { status: 404 }) } },
    'https://admin.sunnyandranney.com/admin/store-hours/',
    { log: quietLog },
  );
  assert.equal(r404.kind, 'missing');

  const r500 = await readBuiltWebsiteHoursImpl(
    { ASSETS: { fetch: async () => new Response('err', { status: 500 }) } },
    'https://admin.sunnyandranney.com/admin/store-hours/',
    { log: quietLog },
  );
  assert.equal(r500.kind, 'corrupt');

  const rBadJson = await readBuiltWebsiteHoursImpl(
    { ASSETS: { fetch: async () => new Response('<html>oops</html>', { status: 200 }) } },
    'https://admin.sunnyandranney.com/admin/store-hours/',
    { log: quietLog },
  );
  assert.equal(rBadJson.kind, 'corrupt');

  const rThrownFetch = await readBuiltWebsiteHoursImpl(
    {
      ASSETS: {
        fetch: async () => {
          throw new Error('network down');
        },
      },
    },
    'https://admin.sunnyandranney.com/admin/store-hours/',
    { log: quietLog },
  );
  assert.equal(rThrownFetch.kind, 'corrupt');

  const rThrownBody = await readBuiltWebsiteHoursImpl(
    {
      ASSETS: {
        fetch: async () => ({
          status: 200,
          ok: true,
          text: async () => {
            throw new Error('stream aborted');
          },
        }),
      },
    },
    'https://admin.sunnyandranney.com/admin/store-hours/',
    { log: quietLog },
  );
  assert.equal(rThrownBody.kind, 'corrupt');

  const rOk = await readBuiltWebsiteHoursImpl(
    {
      ASSETS: {
        fetch: async () =>
          new Response(JSON.stringify({ ...MATCHING_GOOGLE, builtAt: '2026-12-27T08:00:00.000Z' }), { status: 200 }),
      },
    },
    'https://admin.sunnyandranney.com/admin/store-hours/',
    { log: quietLog },
  );
  assert.equal(rOk.kind, 'ok');
  assert.equal(rOk.updatedAt, '2026-12-27T08:00:00.000Z');

  // loadHoursSyncCheckFromDb with websiteRowPromise runs in parallel and integrates website row
  const fakeDb = {
    prepare: () => ({
      all: async () => ({
        results: [
          { key: 'settings:hours', value: JSON.stringify(MATCHING_GOOGLE), updated_at: '2026-12-27 11:00:00' },
          { key: 'settings:apple-hours', value: JSON.stringify(MATCHING_APPLE), updated_at: '2026-12-27 11:05:00' },
        ],
      }),
    }),
  };
  const fromPromise = await loadHoursSyncCheckFromDb(fakeDb, { settings: STANDARD_ADMIN }, '2026-12-27', {
    now: NOW_MS,
    log: quietLog,
    websiteRowPromise: Promise.resolve(rOk),
  });
  assert.equal(fromPromise.allSynced, true);
  assert.equal(fromPromise.sources[1].id, 'website');
  assert.equal(fromPromise.googleMatchesFullWeek, true);

  // triggerLiveGoogleRefreshImpl: uses HOURS_SYNC binding when present (with timeout signal), URL when absent
  let bindingCalled = false;
  let bindingHadSignal = false;
  const viaBinding = await triggerLiveGoogleRefreshImpl(
    {
      SYNC_SECRET: 'secret123',
      HOURS_SYNC: {
        fetch: async (req) => {
          bindingCalled = true;
          bindingHadSignal = Boolean(req.signal);
          assert.equal(req.headers.get('X-Sync-Secret'), 'secret123');
          return new Response(JSON.stringify({ ok: true, rebuildQueued: true }), { status: 200 });
        },
      },
    },
    {
      fetchImpl: async () => {
        throw new Error('should not call URL fetch when HOURS_SYNC is bound');
      },
      log: quietLog,
    },
  );
  assert.equal(bindingCalled, true);
  assert.equal(bindingHadSignal, true);
  assert.deepEqual(viaBinding, { ok: true, rebuildQueued: true });

  let urlCalled = '';
  const viaUrl = await triggerLiveGoogleRefreshImpl(
    { SYNC_SECRET: 'secret123', HOURS_SYNC_URL: 'https://hours-sync.example.test/' },
    {
      fetchImpl: async (url, init) => {
        urlCalled = String(url);
        assert.equal(init.headers['X-Sync-Secret'], 'secret123');
        assert.ok(init.signal);
        return new Response(JSON.stringify({ ok: true, rebuildQueued: false }), { status: 200 });
      },
      log: quietLog,
    },
  );
  assert.equal(urlCalled, 'https://hours-sync.example.test/sync');
  assert.deepEqual(viaUrl, { ok: true, rebuildQueued: false });

  const noSecret = await triggerLiveGoogleRefreshImpl({}, { log: quietLog });
  assert.equal(noSecret.ok, false);
  assert.equal(noSecret.status, 503);

  // triggerLiveAppleRefreshImpl: dispatches apple-hours.yml on main via GitHub API
  let appleDispatchUrl = '';
  let appleDispatchBody = '';
  const appleOk = await triggerLiveAppleRefreshImpl(
    { GITHUB_TOKEN: 'ghp_test123', GITHUB_REPO: 'sunshineonaranneyday/sunnyandranney-site' },
    {
      fetchImpl: async (url, init) => {
        appleDispatchUrl = String(url);
        appleDispatchBody = String(init.body);
        assert.equal(init.method, 'POST');
        assert.equal(init.headers.Authorization, 'Bearer ghp_test123');
        assert.ok(init.signal);
        return new Response(null, { status: 204 });
      },
      log: quietLog,
    },
  );
  assert.deepEqual(appleOk, { ok: true });
  assert.equal(
    appleDispatchUrl,
    'https://api.github.com/repos/sunshineonaranneyday/sunnyandranney-site/actions/workflows/apple-hours.yml/dispatches',
  );
  assert.equal(appleDispatchBody, JSON.stringify({ ref: 'main' }));

  const appleNoToken = await triggerLiveAppleRefreshImpl({}, { log: quietLog });
  assert.equal(appleNoToken.ok, false);
  assert.equal(appleNoToken.status, 503);

  const appleForbidden = await triggerLiveAppleRefreshImpl(
    { GITHUB_TOKEN: 'ghp_readonly' },
    {
      fetchImpl: async () => new Response('Resource not accessible by personal access token', { status: 403 }),
      log: quietLog,
    },
  );
  assert.equal(appleForbidden.ok, false);
  assert.equal(appleForbidden.status, 502);
  assert.match(appleForbidden.message, /Ask Peter Ranney to check the setup/);

  // appleCheckedAt + readAppleLastCheckedAtFromDb: ok:true, ok:false, missing, corrupt, null db
  const appleDb = {
    prepare: () => ({
      first: async () => ({
        value: JSON.stringify({ ok: true, readAt: '2026-12-28T21:35:00.000Z', checkedAt: '2026-12-28T21:35:00.000Z' }),
        updated_at: '2026-12-28 21:35:00',
      }),
    }),
  };
  assert.equal(await readAppleLastCheckedAtFromDb(appleDb), '2026-12-28T21:35:00.000Z');
  const appleFailedDb = {
    prepare: () => ({
      first: async () => ({
        value: JSON.stringify({ ok: false, checkedAt: '2026-12-29T12:00:00.000Z', readAt: '2026-12-28T21:35:00.000Z' }),
        updated_at: '2026-12-29 12:00:00',
      }),
    }),
  };
  assert.equal(await readAppleLastCheckedAtFromDb(appleFailedDb), '2026-12-29T12:00:00.000Z');
  const appleMissingDb = { prepare: () => ({ first: async () => null }) };
  assert.equal(await readAppleLastCheckedAtFromDb(appleMissingDb), null);
  const appleCorruptDb = {
    prepare: () => ({ first: async () => ({ value: '{bad json', updated_at: '2026-12-29 11:00:00' }) }),
  };
  assert.equal(await readAppleLastCheckedAtFromDb(appleCorruptDb), '2026-12-29T11:00:00Z');
  assert.equal(await readAppleLastCheckedAtFromDb(null), null);
  assert.equal(appleCheckedAt(null), null);

  // readAppleWorkflowRunStatusImpl: running, completed, failed, old runs ignored, fail-open on error
  assert.equal(
    await readAppleWorkflowRunStatusImpl(
      { GITHUB_TOKEN: 'ghp_test123' },
      '2026-12-29T16:00:00.000Z',
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              workflow_runs: [{ created_at: '2026-12-29T16:00:02Z', status: 'in_progress', conclusion: null }],
            }),
            { status: 200 },
          ),
        log: quietLog,
      },
    ),
    'running',
  );
  assert.equal(
    await readAppleWorkflowRunStatusImpl(
      { GITHUB_TOKEN: 'ghp_test123' },
      '2026-12-29T16:00:00.000Z',
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              workflow_runs: [{ created_at: '2026-12-29T16:00:02Z', status: 'completed', conclusion: 'failure' }],
            }),
            { status: 200 },
          ),
        log: quietLog,
      },
    ),
    'failed',
  );
  assert.equal(
    await readAppleWorkflowRunStatusImpl(
      { GITHUB_TOKEN: 'ghp_test123' },
      '2026-12-29T16:00:00.000Z',
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              workflow_runs: [{ created_at: '2026-12-28T11:00:00Z', status: 'completed', conclusion: 'failure' }],
            }),
            { status: 200 },
          ),
        log: quietLog,
      },
    ),
    'running',
  );
  assert.equal(await readAppleWorkflowRunStatusImpl({}, '2026-12-29T16:00:00.000Z', { log: quietLog }), 'unknown');

  // validateWebsiteRebuild: refuses unsaved hours, D1 failure, and incomplete Google week (even if website is unknown)
  assert.equal(validateWebsiteRebuild({ settings: { set: false } }, fromPromise).status, 409);
  assert.equal(
    validateWebsiteRebuild({ settings: { set: true } }, { loadError: LOAD_ERROR_MESSAGE, sources: [] }).status,
    503,
  );
  const incompleteGoogle = buildHoursSyncCheck(
    {
      settings: {
        ...STANDARD_ADMIN,
        holidays: [{ date: '2027-01-02', label: 'Day After New Year', closed: true, open: '10:00', close: '17:00' }],
      },
    },
    okRow(MATCHING_GOOGLE, '2026-12-26T14:00:00.000Z'),
    okRow(MATCHING_APPLE, '2026-12-27T11:05:00.000Z'),
    '2026-12-27',
    { now: Date.parse('2026-12-27T07:00:00.000Z'), websiteRow: missingRow() },
  );
  assert.equal(incompleteGoogle.sources[0].status, 'synced');
  assert.equal(incompleteGoogle.sources[1].status, 'unknown');
  assert.equal(incompleteGoogle.googleMatchesFullWeek, false);
  assert.equal(validateWebsiteRebuild({ settings: STANDARD_ADMIN }, incompleteGoogle).status, 409);
  assert.deepEqual(validateWebsiteRebuild({ settings: STANDARD_ADMIN }, fromPromise), { ok: true });
});
