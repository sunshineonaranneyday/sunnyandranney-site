import assert from 'node:assert/strict';
import test from 'node:test';
import { appleBusinessLink, isValidCalendarDate, timeError, upcomingHolidayPresets } from './helpers.mjs';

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
