import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accuracyPercent,
  claimNumber,
  countNumber,
  daysUntilDay,
  rtvNumber,
} from './warehouse-ops.ts';

test('warehouse document numbers pad to 4 digits', () => {
  assert.equal(rtvNumber(7), 'RTV-0007');
  assert.equal(claimNumber(14), 'CLM-0014');
  assert.equal(countNumber(1234), 'CNT-1234');
});

test('accuracyPercent formats basis points cleanly and handles null', () => {
  assert.equal(accuracyPercent(null), 'Not posted yet');
  assert.equal(accuracyPercent(undefined), 'Not posted yet');
  assert.equal(accuracyPercent(9840), '98.4%');
  assert.equal(accuracyPercent(10000), '100.0%');
});

test('daysUntilDay counts calendar days between YYYY-MM-DD strings', () => {
  assert.equal(daysUntilDay('2026-12-18', '2026-12-15'), 3);
  assert.equal(daysUntilDay('2026-12-15', '2026-12-15'), 0);
  assert.equal(daysUntilDay('2026-12-12', '2026-12-15'), -3);
  assert.equal(daysUntilDay(null, '2026-12-15'), null);
});
