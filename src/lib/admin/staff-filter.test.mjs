import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesStaffFilter, needsAnyPin, staffSearchText } from './staff-filter.mjs';

test('needsAnyPin flags active staff missing a clock PIN', () => {
  assert.equal(needsAnyPin({ active: 1, pin_hash: null }, null, true), true);
  assert.equal(needsAnyPin({ active: 1, pin_hash: 'abc' }, null, true), false);
  assert.equal(needsAnyPin({ active: 0, pin_hash: null }, null, true), false);
});

test('needsAnyPin flags active staff with POS enabled but missing a register PIN only when register loaded', () => {
  const person = { active: 1, pin_hash: 'clock_ok' };
  const regNoPin = { has_pin: false };
  const regWithPin = { has_pin: true };
  assert.equal(needsAnyPin(person, regNoPin, true), true);
  assert.equal(needsAnyPin(person, regWithPin, true), false);
  // When Medusa failed to load (registerLoaded = false), do not flag POS gaps.
  assert.equal(needsAnyPin(person, regNoPin, false), false);
});

test('staffSearchText includes name, email, department, and role label', () => {
  const hay = staffSearchText(
    { display_name: 'Elena Martinez', email: 'elena@sunnyandranney.com', gusto_department: 'Sunny & Ranney' },
    'Manager',
  );
  assert.ok(hay.includes('elena martinez'));
  assert.ok(hay.includes('elena@sunnyandranney.com'));
  assert.ok(hay.includes('sunny & ranney'));
  assert.ok(hay.includes('manager'));
});

test('matchesStaffFilter handles empty query, role text match, and all status chips', () => {
  const manager = {
    search: staffSearchText({ display_name: 'Elena Martinez', email: 'elena@example.com' }, 'Manager'),
    needPin: false,
    hasPos: true,
  };
  const missingPin = {
    search: staffSearchText({ display_name: 'Claire Bennett', gusto_department: 'Sunny & Ranney' }, 'Associate'),
    needPin: true,
    hasPos: true,
  };
  const clockOnly = {
    search: staffSearchText({ display_name: 'Devon Brooks' }, null),
    needPin: false,
    hasPos: false,
  };

  assert.equal(matchesStaffFilter(manager, '', 'all'), true);
  assert.equal(matchesStaffFilter(manager, 'manager', 'all'), true);
  assert.equal(matchesStaffFilter(clockOnly, 'manager', 'all'), false);

  assert.equal(matchesStaffFilter(missingPin, '', 'need-pin'), true);
  assert.equal(matchesStaffFilter(manager, '', 'need-pin'), false);

  assert.equal(matchesStaffFilter(manager, '', 'pos'), true);
  assert.equal(matchesStaffFilter(clockOnly, '', 'pos'), false);

  assert.equal(matchesStaffFilter(clockOnly, '', 'clock-only'), true);
  assert.equal(matchesStaffFilter(manager, '', 'clock-only'), false);

  // Combined query + chip filter.
  assert.equal(matchesStaffFilter(missingPin, 'claire', 'need-pin'), true);
  assert.equal(matchesStaffFilter(missingPin, 'elena', 'need-pin'), false);
});
