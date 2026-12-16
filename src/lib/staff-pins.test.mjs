import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Verify the route guard patterns in medusa-admin.ts keep staff PIN routes
// isolated from the general /api/admin/medusa/* proxy while allowing our
// dedicated manager-checked routes.
const medusaAdminSrc = fs.readFileSync(
  path.resolve('src/lib/medusa-admin.ts'),
  'utf8',
);

const medusaPathMatch = medusaAdminSrc.match(/export const MEDUSA_PATH = (\/.*\/);/);
const staffPathMatch = medusaAdminSrc.match(/export const STAFF_MEDUSA_PATH =\s*(\/.*\/);/);
assert.ok(medusaPathMatch, 'MEDUSA_PATH found');
assert.ok(staffPathMatch, 'STAFF_MEDUSA_PATH found');

const MEDUSA_PATH = new RegExp(medusaPathMatch[1].slice(1, -1));
const STAFF_MEDUSA_PATH = new RegExp(staffPathMatch[1].slice(1, -1));

test('register-staff routes stay out of the general /api/admin/medusa/* proxy', () => {
  assert.equal(MEDUSA_PATH.test('register-staff'), false);
  assert.equal(MEDUSA_PATH.test('register-staff/directory'), false);
  assert.equal(MEDUSA_PATH.test('register-staff/rs_1/pin'), false);
});

test('STAFF_MEDUSA_PATH permits only the exact register-staff endpoints', () => {
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/directory'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/pin'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/role'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/deactivate'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/../registers'), false);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/other'), false);
  assert.equal(STAFF_MEDUSA_PATH.test('registers'), false);
});
