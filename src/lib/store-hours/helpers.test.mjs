import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  appleBusinessLink,
  appleCheckToast,
  applePanel,
  gbpErrorMessage,
  googlePanel,
  isAppleCheckFresher,
  isValidCalendarDate,
  timeError,
  upcomingHolidayPresets,
} from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

test('validates calendar dates and Apple Business links', () => {
  assert.equal(isValidCalendarDate('2026-11-26'), true);
  assert.equal(isValidCalendarDate('2026-02-29'), false);
  assert.equal(isValidCalendarDate('2028-02-29'), true);
  assert.equal(isValidCalendarDate('2026-13-01'), false);

  assert.equal(appleBusinessLink('https://business.apple.com/locations/abc'), 'https://business.apple.com/locations/abc');
  assert.equal(appleBusinessLink('https://businessconnect.apple.com/place/1'), 'https://businessconnect.apple.com/place/1');
  assert.equal(appleBusinessLink('http://business.apple.com/place/1'), null);
  assert.equal(appleBusinessLink('https://evil.example/business.apple.com'), null);
  assert.equal(appleBusinessLink(''), null);
});

test('distinguishes missing time from closing before opening', () => {
  assert.equal(timeError('', '17:00'), 'Enter both times.');
  assert.equal(timeError('10:00', ''), 'Enter both times.');
  assert.equal(timeError('17:00', '10:00'), 'Closing time must be after opening time.');
  assert.equal(timeError('10:00', '17:00'), null);
});

test('returns upcoming US holiday presets with date and label only', () => {
  const presets = upcomingHolidayPresets('2026-12-27');
  assert.equal(presets[0].date, '2027-01-01');
  assert.equal(presets[0].label, "New Year's Day");
  assert.equal(presets.length, 7);
  for (const p of presets) {
    assert.deepEqual(Object.keys(p).sort(), ['date', 'label']);
  }
});

test('maps only fixed Google OAuth error codes and never echoes raw URL text', () => {
  assert.equal(gbpErrorMessage(null), null);
  assert.equal(gbpErrorMessage(''), null);
  assert.match(gbpErrorMessage('api_not_approved') ?? '', /quota is 0/);
  assert.match(gbpErrorMessage('expired_state') ?? '', /expired/);
  assert.equal(gbpErrorMessage('Injected spoofed text'), 'Google could not be connected. Try again.');
});

test('googlePanel computes exact badge, status line, and actions for every state and role', () => {
  const base = {
    configured: false,
    live: true,
    ready: false,
    can_connect: true,
    source: null,
    needs_location: false,
    connection_error: null,
    account_email: null,
    location_title: null,
    location_address: null,
    synced: false,
    synced_at: null,
    error: null,
    conflict: null,
  };

  // Not connected: owner gets Connect, manager gets ask-owner copy and no actions
  const notConnOwner = googlePanel(base, true, true);
  assert.equal(notConnOwner.badge.label, 'Google not connected');
  assert.deepEqual(notConnOwner.actions, ['connect']);

  const notConnMgr = googlePanel(base, false, true);
  assert.equal(notConnMgr.badge.label, 'Google not connected');
  assert.match(notConnMgr.statusLine, /store owner/);
  assert.deepEqual(notConnMgr.actions, []);

  // Cannot connect (server env missing)
  const cantConn = googlePanel({ ...base, can_connect: false }, true, true);
  assert.deepEqual(cantConn.actions, []);
  assert.match(cantConn.statusLine, /not configured on Medusa/);

  // Needs location: owner gets reconnect + disconnect; manager gets none
  const needsLocOwner = googlePanel({ ...base, needs_location: true, source: 'oauth' }, true, true);
  assert.equal(needsLocOwner.badge.label, 'Pick Google location');
  assert.deepEqual(needsLocOwner.actions, ['reconnect', 'disconnect']);

  const needsLocMgr = googlePanel({ ...base, needs_location: true, source: 'oauth' }, false, true);
  assert.match(needsLocMgr.statusLine, /store owner/);
  assert.deepEqual(needsLocMgr.actions, []);

  // Connected via OAuth & synced: no retry/send button, owner gets reconnect + disconnect
  const syncedOauth = googlePanel(
    {
      ...base,
      configured: true,
      ready: true,
      source: 'oauth',
      synced: true,
      synced_at: '2026-12-27T17:00:00.000Z',
      location_title: 'Sunny & Ranney',
      location_address: '109 Oak St, Roswell, GA',
      account_email: 'owner@example.com',
    },
    true,
    true,
  );
  assert.equal(syncedOauth.badge.label, 'Google synced');
  assert.match(syncedOauth.statusLine, /Sunny & Ranney/);
  assert.deepEqual(syncedOauth.actions, ['reconnect', 'disconnect']);

  // Connected via OAuth & synced, but live Google drifted -> shows out of sync badge + send button
  const driftedOauth = googlePanel(
    {
      ...base,
      configured: true,
      ready: true,
      source: 'oauth',
      synced: true,
      synced_at: '2026-12-27T17:00:00.000Z',
      location_title: 'Sunny & Ranney',
      location_address: '109 Oak St, Roswell, GA',
      account_email: 'owner@example.com',
    },
    true,
    true,
    true,
  );
  assert.equal(driftedOauth.badge.label, 'Google out of sync');
  assert.deepEqual(driftedOauth.actions, ['send', 'reconnect', 'disconnect']);
  assert.match(driftedOauth.statusLine, /Click Send hours to Google/);

  const driftedConflict = googlePanel(
    {
      ...base,
      configured: true,
      ready: true,
      source: 'oauth',
      synced: true,
      conflict: { differences: ['Monday differs'] },
    },
    true,
    true,
    true,
  );
  assert.equal(driftedConflict.badge.label, 'Google has other hours');
  assert.match(driftedConflict.statusLine, /Review the differences above/);
  assert.doesNotMatch(driftedConflict.statusLine, /Send hours to Google/);

  const driftedError = googlePanel(
    {
      ...base,
      configured: true,
      ready: true,
      source: 'oauth',
      synced: true,
      error: 'Temporary Google error',
    },
    true,
    true,
    true,
  );
  assert.deepEqual(driftedError.actions, ['retry', 'reconnect', 'disconnect']);
  assert.match(driftedError.statusLine, /Click Retry Google sync/);
  assert.doesNotMatch(driftedError.statusLine, /Send hours to Google/);

  // Connected via OAuth, failed sync -> shows retry
  const failedOauth = googlePanel(
    { ...base, configured: true, ready: true, source: 'oauth', error: 'Quota exceeded' },
    true,
    true,
  );
  assert.equal(failedOauth.badge.label, 'Google error');
  assert.deepEqual(failedOauth.actions, ['retry', 'reconnect', 'disconnect']);

  // Connected via OAuth, not synced yet, no error -> shows send (not retry)
  const unsyncedOauth = googlePanel(
    { ...base, configured: true, ready: true, source: 'oauth' },
    true,
    true,
  );
  assert.equal(unsyncedOauth.badge.label, 'Google needs push');
  assert.deepEqual(unsyncedOauth.actions, ['send', 'reconnect', 'disconnect']);

  // Connected via env vars: never shows connect/reconnect/disconnect
  const envSynced = googlePanel(
    { ...base, configured: true, ready: true, source: 'env', synced: true, synced_at: '2026-12-27T17:00:00.000Z' },
    true,
    true,
  );
  assert.equal(envSynced.badge.label, 'Google synced');
  assert.deepEqual(envSynced.actions, []);

  // Test copy: never shows push/retry, says test copy
  const copyOauth = googlePanel(
    { ...base, configured: true, live: false, ready: false, source: 'oauth', location_title: 'Sunny & Ranney' },
    true,
    true,
  );
  assert.equal(copyOauth.badge.label, 'Google off (test copy)');
  assert.match(copyOauth.statusLine, /test copy/);
  assert.deepEqual(copyOauth.actions, ['reconnect', 'disconnect']);

  // Unreadable stored token: shows error badge + reconnect + disconnect
  const unreadable = googlePanel(
    {
      ...base,
      configured: false,
      source: 'oauth',
      connection_error: 'Google connection can’t be read. Click Reconnect Google.',
      error: 'Google connection can’t be read. Click Reconnect Google.',
    },
    true,
    true,
  );
  assert.equal(unreadable.badge.label, 'Google error');
  assert.deepEqual(unreadable.actions, ['reconnect', 'disconnect']);
});

test('applePanel auto-clears from the Apple Maps check and surfaces live drift', () => {
  const needsUpdateManual = {
    synced: false,
    needs_update: true,
    marked_at: null,
    marked_by: null,
    changes: ['Sunday: 11am-2pm'],
  };
  const markedSyncedManual = {
    synced: true,
    needs_update: false,
    marked_at: '2026-12-27T23:58:00.000Z',
    marked_by: 'peter@example.com',
    changes: [],
  };

  // Automatic check confirms Apple Maps matches Admin -> auto-clears without manual click or leftover API intro
  const autoSynced = applePanel(
    needsUpdateManual,
    { status: 'synced', checkedAt: '2026-12-28T21:35:00.000Z', diffs: [] },
    true,
  );
  assert.equal(autoSynced.badge.label, 'Apple synced');
  assert.equal(autoSynced.badge.cls, 'badge badge-approved');
  assert.equal(autoSynced.markDisabled, true);
  assert.equal(autoSynced.markLabel, 'Apple is up to date');
  assert.deepEqual(autoSynced.diffs, []);
  assert.match(autoSynced.statusLine, /^Apple Maps matched Admin \(checked/);

  // Automatic check detects drift even if someone previously clicked "I updated Apple"
  const liveDrifted = applePanel(
    markedSyncedManual,
    { status: 'out_of_sync', checkedAt: '2026-12-28T21:35:00.000Z', diffs: ['Monday: shows Closed (Admin has 11am-2pm)'] },
    true,
  );
  assert.equal(liveDrifted.badge.label, 'Apple needs update');
  assert.equal(liveDrifted.badge.cls, 'badge badge-warn');
  assert.equal(liveDrifted.markDisabled, false);
  assert.equal(liveDrifted.markLabel, 'I updated Apple');
  assert.equal(liveDrifted.diffsTitle, 'Apple Maps currently differs from Admin:');
  assert.deepEqual(liveDrifted.diffs, ['Monday: shows Closed (Admin has 11am-2pm)']);
  assert.match(liveDrifted.statusLine, /^Apple Maps differed from Admin \(checked/);

  // out_of_sync with empty live diffs falls back to Medusa changes (or omits diff box when none)
  const driftedFallback = applePanel(
    needsUpdateManual,
    { status: 'out_of_sync', checkedAt: '2026-12-28T21:35:00.000Z', diffs: [] },
    true,
  );
  assert.equal(driftedFallback.diffsTitle, 'Changed since Apple was last updated:');
  assert.deepEqual(driftedFallback.diffs, ['Sunday: 11am-2pm']);
  const driftedNoDiffs = applePanel(
    markedSyncedManual,
    { status: 'out_of_sync', checkedAt: '2026-12-28T21:35:00.000Z', diffs: [] },
    true,
  );
  assert.equal(driftedNoDiffs.diffsTitle, null);
  assert.deepEqual(driftedNoDiffs.diffs, []);

  // Marked updated in Apple Business, waiting on automatic check
  const pendingCheck = applePanel(
    { synced: true, needs_update: false, marked_at: '2026-12-28T22:00:00.000Z', marked_by: 'peter@example.com', changes: [] },
    { status: 'pending', checkedAt: '2026-12-28T21:35:00.000Z', diffs: [] },
    true,
  );
  assert.equal(pendingCheck.badge.label, 'Apple check pending');
  assert.equal(pendingCheck.badge.cls, 'badge');
  assert.equal(pendingCheck.markDisabled, true);
  assert.equal(pendingCheck.markLabel, 'Marked updated');
  assert.match(pendingCheck.statusLine, /Click Check Apple now or wait for the morning check/);

  // Error or stale check NEVER shows green "Apple synced" even if manually marked
  const errorSynced = applePanel(markedSyncedManual, { status: 'error', checkedAt: null, diffs: [] }, true);
  assert.equal(errorSynced.badge.label, 'Apple not confirmed');
  assert.equal(errorSynced.badge.cls, 'badge');
  assert.match(errorSynced.statusLine, /last Apple Maps check failed/);
  assert.match(errorSynced.statusLine, /Last marked updated by peter@example.com/);
  assert.equal(errorSynced.markDisabled, true);

  const staleSynced = applePanel(markedSyncedManual, { status: 'stale', checkedAt: '2026-12-20T12:00:00.000Z', diffs: [] }, true);
  assert.equal(staleSynced.badge.label, 'Apple not confirmed');
  assert.equal(staleSynced.badge.cls, 'badge');
  assert.match(staleSynced.statusLine, /over 3 days old/);
  assert.match(staleSynced.statusLine, /Last marked updated by peter@example.com/);

  const errorNeedsUpdate = applePanel(needsUpdateManual, { status: 'error', checkedAt: null, diffs: [] }, true);
  assert.equal(errorNeedsUpdate.badge.label, 'Apple needs update');
  assert.equal(errorNeedsUpdate.diffsTitle, 'Changed since Apple was last updated:');
  assert.deepEqual(errorNeedsUpdate.diffs, ['Sunday: 11am-2pm']);
  assert.equal(errorNeedsUpdate.markDisabled, false);

  // Unknown or missing syncCheck falls back to Medusa manual state with unified "Apple synced" label
  const unknownSynced = applePanel(markedSyncedManual, { status: 'unknown', checkedAt: null, diffs: [] }, true);
  assert.equal(unknownSynced.badge.label, 'Apple synced');
  assert.equal(unknownSynced.badge.cls, 'badge badge-approved');
  assert.equal(unknownSynced.markDisabled, true);

  const nullSynced = applePanel(markedSyncedManual, null, true);
  assert.equal(nullSynced.badge.label, 'Apple synced');
  assert.equal(nullSynced.markDisabled, true);

  const unknownUnconfirmed = applePanel(
    { synced: false, needs_update: false, marked_at: null, marked_by: null, changes: [] },
    { status: 'unknown', checkedAt: null, diffs: [] },
    true,
  );
  assert.equal(unknownUnconfirmed.badge.label, 'Apple not confirmed');
  assert.equal(unknownUnconfirmed.markDisabled, false);

  // Before initial save in Admin
  const unsaved = applePanel(
    needsUpdateManual,
    { status: 'uncompared', checkedAt: '2026-12-28T21:35:00.000Z', diffs: [] },
    false,
  );
  assert.equal(unsaved.badge.label, 'Apple not confirmed');
  assert.equal(unsaved.diffs.length, 0);
});

test('isAppleCheckFresher and appleCheckToast handle every polling baseline and status', () => {
  assert.equal(isAppleCheckFresher(null, null), false);
  assert.equal(isAppleCheckFresher('', '2026-12-28T21:35:00.000Z'), false);
  assert.equal(isAppleCheckFresher('2026-12-28T21:35:00.000Z', null), true);
  assert.equal(isAppleCheckFresher('2026-12-28T21:35:00.000Z', '2026-12-28T21:35:00.000Z'), false);
  assert.equal(isAppleCheckFresher('2026-12-28T21:34:59.000Z', '2026-12-28T21:35:00.000Z'), false);
  assert.equal(isAppleCheckFresher('2026-12-28T21:35:01.000Z', '2026-12-28T21:35:00.000Z'), true);
  assert.equal(isAppleCheckFresher('not-a-date', 'not-a-date'), false);
  assert.equal(isAppleCheckFresher('not-a-date-b', 'not-a-date-a'), true);

  assert.deepEqual(appleCheckToast('synced'), { text: 'Apple Maps matches Admin.', tone: 'ok' });
  assert.deepEqual(appleCheckToast('out_of_sync'), {
    text: 'Apple Maps still shows different hours than Admin.',
    tone: 'error',
  });
  assert.deepEqual(appleCheckToast('error'), {
    text: 'Could not read Apple Maps right now. Try again in a moment.',
    tone: 'error',
  });
  assert.deepEqual(appleCheckToast('pending'), { text: 'Checked Apple Maps.', tone: 'ok' });
});

test('StoreHoursApp and shared toast-event helper stay SSR-safe with one shell listener', () => {
  const shellImport = /import[^;]*['"][^'"]*admin\/shell['"]/;
  const appSrc = readFileSync(resolve(HERE, '../../components/store-hours/StoreHoursApp.tsx'), 'utf8');
  const toastSrc = readFileSync(resolve(HERE, '../admin/toast-event.ts'), 'utf8');
  const shellSrc = readFileSync(resolve(HERE, '../admin/shell.ts'), 'utf8');
  const storeMountSrc = readFileSync(resolve(HERE, '../../components/store-hours/mount.ts'), 'utf8');
  const emailMountSrc = readFileSync(resolve(HERE, '../../components/email/mount.ts'), 'utf8');

  assert.doesNotMatch(appSrc, shellImport);
  assert.doesNotMatch(toastSrc, shellImport);
  assert.match(appSrc, /from\s+['"]@\/lib\/admin\/toast-event['"]/);
  assert.match(shellSrc, /addEventListener\(ADMIN_TOAST_EVENT/);
  assert.doesNotMatch(storeMountSrc, /admin:toast|ADMIN_TOAST_EVENT/);
  assert.doesNotMatch(emailMountSrc, /admin:toast|ADMIN_TOAST_EVENT/);
});
