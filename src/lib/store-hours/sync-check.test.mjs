import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHoursSyncCheck, normalizeTimestamp } from './sync-check.mjs';

const ADMIN_DEFAULT = {
  set: true,
  regular: [
    { day: 0, closed: false, open: '11:00', close: '14:00' },
    { day: 1, closed: false, open: '11:00', close: '14:00' },
    { day: 2, closed: false, open: '10:00', close: '17:00' },
    { day: 3, closed: false, open: '10:00', close: '17:00' },
    { day: 4, closed: false, open: '10:00', close: '17:00' },
    { day: 5, closed: false, open: '10:00', close: '17:00' },
    { day: 6, closed: false, open: '10:00', close: '17:00' },
  ],
  holidays: [],
};

const D1_GOOGLE_MATCHING = {
  data: {
    days: [
      { day: 'Monday', open: '11:00', close: '14:00', closed: false },
      { day: 'Tuesday', open: '10:00', close: '17:00', closed: false },
      { day: 'Wednesday', open: '10:00', close: '17:00', closed: false },
      { day: 'Thursday', open: '10:00', close: '17:00', closed: false },
      { day: 'Friday', open: '10:00', close: '17:00', closed: false },
      { day: 'Saturday', open: '10:00', close: '17:00', closed: false },
      { day: 'Sunday', open: '11:00', close: '14:00', closed: false },
    ],
    holidays: [],
  },
  updatedAt: '2026-12-27 11:00:00',
};

const D1_APPLE_MATCHING = {
  data: {
    ok: true,
    checkedAt: '2026-12-27T11:05:00.000Z',
    readAt: '2026-12-27T11:05:00.000Z',
    apple: {
      name: 'Sunny & Ranney',
      week: {
        Monday: [[11 * 3600, 14 * 3600]],
        Tuesday: [[10 * 3600, 17 * 3600]],
        Wednesday: [[10 * 3600, 17 * 3600]],
        Thursday: [[10 * 3600, 17 * 3600]],
        Friday: [[10 * 3600, 17 * 3600]],
        Saturday: [[10 * 3600, 17 * 3600]],
        Sunday: [[11 * 3600, 14 * 3600]],
      },
      specials: [],
      closure: null,
      noHours: false,
    },
  },
  updatedAt: '2026-12-27 11:05:00',
};

test('normalizes SQLite UTC timestamps and ISO strings cleanly', () => {
  assert.equal(normalizeTimestamp('2026-12-27 11:00:00'), '2026-12-27T11:00:00Z');
  assert.equal(normalizeTimestamp('2026-12-27T11:05:00.000Z'), '2026-12-27T11:05:00.000Z');
  assert.equal(normalizeTimestamp('not-a-date'), null);
  assert.equal(normalizeTimestamp(null), null);
});

test('reports all in sync when Google/website and Apple Maps match Admin', () => {
  const result = buildHoursSyncCheck(ADMIN_DEFAULT, D1_GOOGLE_MATCHING, D1_APPLE_MATCHING, '2026-12-27');
  assert.equal(result.allSynced, true);
  assert.equal(result.outOfSyncCount, 0);
  assert.equal(result.issueCount, 0);
  assert.match(result.adminSummary, /Tue–Sat, 10am–5pm/);
  assert.equal(result.sources[0].status, 'synced');
  assert.equal(result.sources[0].checkedAt, '2026-12-27T11:00:00Z');
  assert.deepEqual(result.sources[0].diffs, []);
  assert.equal(result.sources[1].status, 'synced');
  assert.deepEqual(result.sources[1].diffs, []);
});

test('pinpoints exact weekday and upcoming-week holiday mismatches on Google/website and Apple Maps', () => {
  const adminEdited = {
    ...ADMIN_DEFAULT,
    regular: ADMIN_DEFAULT.regular.map((d) => (d.day === 1 ? { ...d, closed: true } : d)),
    holidays: [
      { date: '2027-01-01', label: "New Year's Day", closed: true, open: '10:00', close: '17:00' },
      // Far future holiday (> 7 days ahead) must NOT trigger a false mismatch against 7-day Google Places cache
      { date: '2027-07-04', label: 'Independence Day', closed: true, open: '10:00', close: '17:00' },
    ],
  };

  const result = buildHoursSyncCheck(adminEdited, D1_GOOGLE_MATCHING, D1_APPLE_MATCHING, '2026-12-27');
  assert.equal(result.allSynced, false);
  assert.equal(result.outOfSyncCount, 2);

  // Google/website still shows Monday 11am-2pm and New Year's Day open 10am-5pm (not closed)
  assert.equal(result.sources[0].status, 'out_of_sync');
  assert.deepEqual(result.sources[0].diffs, [
    'Monday: shows 11am–2pm (Admin has Closed)',
    "New Year's Day, Fri, Jan 1: shows 10am–5pm (Admin has Closed)",
  ]);

  // Apple Maps also flags Monday and New Year's Day
  assert.equal(result.sources[1].status, 'out_of_sync');
  assert.equal(result.sources[1].diffs.length, 2);
  assert.match(result.sources[1].diffs[0], /^Monday: shows 11am–2pm \(Admin has Closed\)$/);
  assert.match(result.sources[1].diffs[1], /New Year's Day.*shows 10am–5pm \(Admin has Closed\)/);
});

test('handles missing or failed D1 snapshots cleanly without crashing', () => {
  const result = buildHoursSyncCheck(
    ADMIN_DEFAULT,
    null,
    { data: { ok: false, checkedAt: '2026-12-27T11:05:00.000Z', error: 'Apple page unreadable' }, updatedAt: null },
    '2026-12-27',
  );
  assert.equal(result.allSynced, false);
  assert.equal(result.outOfSyncCount, 0);
  assert.equal(result.issueCount, 2);
  assert.equal(result.sources[0].status, 'unknown');
  assert.equal(result.sources[1].status, 'error');
  assert.equal(result.sources[1].note, 'Apple page unreadable');
});
