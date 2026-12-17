import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './admin/d1-for-tests.mjs';
import { hashPin } from './time-clock/pin.mjs';
import {
  checkRegisterStaffPermission,
  executeStaffAvatar,
  executeStaffSave,
  isRegisterRole,
  isRegisterStaffId,
  MAX_AVATAR_BASE64_CHARS,
  planRegisterStaffSync,
  REGISTER_PIN_RE,
  REGISTER_ROLES,
  ROLE_LABELS,
  STAFF_MEDUSA_PATH,
} from './staff-pins.mjs';

test('STAFF_MEDUSA_PATH permits only the exact register-staff endpoints', () => {
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/directory'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/pin'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/role'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/deactivate'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/avatar'), true);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/../registers'), false);
  assert.equal(STAFF_MEDUSA_PATH.test('register-staff/rs_123/other'), false);
  assert.equal(STAFF_MEDUSA_PATH.test('registers'), false);
});

test('role and id validators enforce allowed values', () => {
  assert.deepEqual([...REGISTER_ROLES], ['associate', 'manager', 'owner']);
  assert.equal(ROLE_LABELS.owner, 'Owner');
  assert.equal(isRegisterRole('manager'), true);
  assert.equal(isRegisterRole('superadmin'), false);
  assert.equal(isRegisterStaffId('rs_01ABC-9'), true);
  assert.equal(isRegisterStaffId('../bad'), false);
  assert.equal(REGISTER_PIN_RE.test('2468'), true);
  assert.equal(REGISTER_PIN_RE.test('12345'), false);
});

test('planRegisterStaffSync creates when missing or inactive, and requires a 4-digit PIN', () => {
  const missingPin = planRegisterStaffSync({
    existing: null,
    wantPos: true,
    staffId: 'stf-1',
    displayName: 'Jordan Lee',
    role: 'associate',
    pin: '',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.equal(missingPin.ok, false);
  if (!missingPin.ok) assert.equal(missingPin.status, 400);

  const badPin = planRegisterStaffSync({
    existing: null,
    wantPos: true,
    staffId: 'stf-1',
    displayName: 'Jordan Lee',
    role: 'associate',
    pin: '123456',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.equal(badPin.ok, false);
  if (!badPin.ok) assert.equal(badPin.status, 400);

  // Inactive Medusa row is treated as not active: reactivate via POST register-staff with a new PIN.
  const inactive = {
    id: 'rs_old',
    staff_id: 'stf-1',
    display_name: 'Jordan Lee',
    role: 'associate',
    active: false,
    has_pin: false,
  };
  const reactivate = planRegisterStaffSync({
    existing: inactive,
    wantPos: true,
    staffId: 'stf-1',
    displayName: 'Jordan Lee',
    role: 'manager',
    pin: '2468',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.deepEqual(reactivate, {
    ok: true,
    ops: [
      {
        path: 'register-staff',
        body: {
          staff_id: 'stf-1',
          display_name: 'Jordan Lee',
          role: 'manager',
          pin: '2468',
          acted_by: 'mgr@example.test',
        },
      },
    ],
  });

  // Skipping deactivate when entry is already inactive produces no ops.
  const alreadyOff = planRegisterStaffSync({
    existing: inactive,
    wantPos: false,
    staffId: 'stf-1',
    displayName: 'Jordan Lee',
    role: 'associate',
    pin: '',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.deepEqual(alreadyOff, { ok: true, ops: [] });
});

test('planRegisterStaffSync updates name/role via register-staff/:id and PIN via /:id/pin', () => {
  const existing = {
    id: 'rs_1',
    staff_id: 'stf-1',
    display_name: 'Hannah Brooks',
    role: 'associate',
    active: true,
    has_pin: true,
  };

  const updateBoth = planRegisterStaffSync({
    existing,
    wantPos: true,
    staffId: 'stf-1',
    displayName: 'Hannah B.',
    role: 'manager',
    pin: '9753',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.deepEqual(updateBoth, {
    ok: true,
    ops: [
      {
        path: 'register-staff/rs_1',
        body: { display_name: 'Hannah B.', role: 'manager', acted_by: 'mgr@example.test' },
      },
      {
        path: 'register-staff/rs_1/pin',
        body: { pin: '9753', acted_by: 'mgr@example.test' },
      },
    ],
  });

  const deactivate = planRegisterStaffSync({
    existing,
    wantPos: false,
    staffId: 'stf-1',
    displayName: 'Hannah Brooks',
    role: 'associate',
    pin: '',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.deepEqual(deactivate, {
    ok: true,
    ops: [{ path: 'register-staff/rs_1/deactivate', body: { acted_by: 'mgr@example.test' } }],
  });
});

test('non-owner managers cannot assign, modify, or remove the Owner role', () => {
  const grantOwner = planRegisterStaffSync({
    existing: null,
    wantPos: true,
    staffId: 'stf-2',
    displayName: 'Self Promote',
    role: 'owner',
    pin: '2468',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.equal(grantOwner.ok, false);
  if (!grantOwner.ok) assert.equal(grantOwner.status, 403);

  const existingOwner = {
    id: 'rs_owner',
    staff_id: 'stf-owner',
    display_name: 'Store Owner',
    role: 'owner',
    active: true,
    has_pin: true,
  };
  const demoteOwner = planRegisterStaffSync({
    existing: existingOwner,
    wantPos: true,
    staffId: 'stf-owner',
    displayName: 'Store Owner',
    role: 'associate',
    pin: '',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.equal(demoteOwner.ok, false);
  if (!demoteOwner.ok) assert.equal(demoteOwner.status, 403);

  const removeOwner = planRegisterStaffSync({
    existing: existingOwner,
    wantPos: false,
    staffId: 'stf-owner',
    displayName: 'Store Owner',
    role: 'owner',
    pin: '',
    isOwner: false,
    actor: 'mgr@example.test',
  });
  assert.equal(removeOwner.ok, false);
  if (!removeOwner.ok) assert.equal(removeOwner.status, 403);

  // Store owner CAN assign and demote Owner.
  const ownerGrant = planRegisterStaffSync({
    existing: null,
    wantPos: true,
    staffId: 'stf-2',
    displayName: 'Co-Owner',
    role: 'owner',
    pin: '2468',
    isOwner: true,
    actor: 'owner@example.test',
  });
  assert.equal(ownerGrant.ok, true);

  // Register-staff POS-only permission guard.
  assert.equal(
    checkRegisterStaffPermission({ action: 'role', existingRole: 'associate', nextRole: 'owner', isOwner: false }).ok,
    false,
  );
  assert.equal(
    checkRegisterStaffPermission({ action: 'pin', existingRole: 'owner', isOwner: false }).ok,
    false,
  );
  assert.equal(
    checkRegisterStaffPermission({ action: 'deactivate', existingRole: 'owner', isOwner: false }).ok,
    false,
  );
  assert.equal(
    checkRegisterStaffPermission({ action: 'role', existingRole: 'owner', nextRole: 'manager', isOwner: true }).ok,
    true,
  );
});

function makeD1Store(db) {
  const now = () => new Date().toISOString();
  return {
    getStaff: (id) => db.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first(),
    createStaff: async (input) => {
      const id = crypto.randomUUID();
      const ts = now();
      await db
        .prepare(
          `INSERT INTO staff (id, display_name, email, overtime_eligible, pin_hash, pin_salt, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, input.name, input.email, input.overtimeEligible ? 1 : 0, input.pin?.hash ?? null, input.pin?.salt ?? null, ts, ts)
        .run();
      return id;
    },
    updateStaff: async (id, input) => {
      const cur = await db.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first();
      if (!cur) return false;
      await db
        .prepare(
          `UPDATE staff SET display_name = ?, email = ?, overtime_eligible = ?, active = ?, store_staff = ?,
             pin_hash = COALESCE(?, pin_hash), pin_salt = COALESCE(?, pin_salt), updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          input.name,
          input.email,
          input.overtimeEligible ? 1 : 0,
          input.active ? 1 : 0,
          input.storeStaff ? 1 : 0,
          input.pin?.hash ?? null,
          input.pin?.salt ?? null,
          now(),
          id,
        )
        .run();
      return true;
    },
    deleteStaff: async (id) => {
      await db.prepare('DELETE FROM staff WHERE id = ?').bind(id).run();
    },
    restoreStaff: async (prev) => {
      await db
        .prepare(
          `UPDATE staff SET display_name = ?, email = ?, overtime_eligible = ?, active = ?, store_staff = ?,
             pin_hash = ?, pin_salt = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          prev.display_name,
          prev.email,
          prev.overtime_eligible,
          prev.active,
          prev.store_staff,
          prev.pin_hash,
          prev.pin_salt,
          now(),
          prev.id,
        )
        .run();
    },
  };
}

test('executeStaffSave rolls back D1 on Medusa failure for both Add and Edit', async () => {
  const { db } = database();
  const store = makeD1Store(db);

  // Add fails on Medusa POST -> newly inserted D1 row is deleted so retry never duplicates.
  const failedAdd = await executeStaffSave({
    body: { name: 'Avery Parker', email: 'avery@example.test', pin: '2468', posEnabled: true, posRole: 'associate', posChanged: true },
    admin: { email: 'mgr@example.test', owner: false },
    medusaEnabled: true,
    listRegisterStaff: async () => [],
    postMedusa: async () => {
      const err = new Error('Medusa 500');
      err.status = 502;
      throw err;
    },
    hashPin,
    store,
  });
  assert.equal(failedAdd.status, 502);
  const afterFailedAdd = await db.prepare('SELECT * FROM staff').all();
  assert.equal(afterFailedAdd.results.length, 0);

  // Successful Add creates D1 + Medusa.
  const calls = [];
  const okAdd = await executeStaffSave({
    body: { name: 'Avery Parker', email: 'avery@example.test', pin: '2468', posEnabled: true, posRole: 'associate', posChanged: true },
    admin: { email: 'mgr@example.test', owner: false },
    medusaEnabled: true,
    listRegisterStaff: async () => [],
    postMedusa: async (path, body) => {
      calls.push({ path, body });
      return { ok: true };
    },
    hashPin,
    store,
  });
  assert.equal(okAdd.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, 'register-staff');
  const staffId = okAdd.body.id;

  // Edit fails on Medusa POST -> D1 row is restored to its previous display_name.
  const failedEdit = await executeStaffSave({
    body: { id: staffId, name: 'Avery Renamed', email: 'avery@example.test', pin: '', active: true, overtimeEligible: true, storeStaff: true, posEnabled: true, posRole: 'manager', posChanged: true },
    admin: { email: 'mgr@example.test', owner: false },
    medusaEnabled: true,
    listRegisterStaff: async () => [
      { id: 'rs_1', staff_id: staffId, display_name: 'Avery Parker', role: 'associate', active: true, has_pin: true },
    ],
    postMedusa: async () => {
      const err = new Error('Medusa down');
      err.status = 502;
      throw err;
    },
    hashPin,
    store,
  });
  assert.equal(failedEdit.status, 502);
  const restored = await store.getStaff(staffId);
  assert.equal(restored.display_name, 'Avery Parker');
});

test('executeStaffSave skips Medusa on clock-only edits and rejects invalid roles or unauthorized Owner grants', async () => {
  const { db } = database();
  const store = makeD1Store(db);
  const id = await store.createStaff({ name: 'Claire Bennett', email: null, overtimeEligible: true, pin: null });

  // Clock-only edit with posChanged: false succeeds even when Medusa throws.
  const clockOnly = await executeStaffSave({
    body: { id, name: 'Claire B.', email: '', pin: '123456', active: true, overtimeEligible: false, storeStaff: true, posEnabled: false, posRole: 'associate', posChanged: false },
    admin: { email: 'mgr@example.test', owner: false },
    medusaEnabled: true,
    listRegisterStaff: async () => {
      throw new Error('Should not call Medusa');
    },
    postMedusa: async () => {
      throw new Error('Should not call Medusa');
    },
    hashPin,
    store,
  });
  assert.equal(clockOnly.status, 200);
  const updated = await store.getStaff(id);
  assert.equal(updated.display_name, 'Claire B.');
  assert.equal(updated.overtime_eligible, 0);

  // Invalid posRole returns 400.
  const badRole = await executeStaffSave({
    body: { id, name: 'Claire B.', email: '', pin: '', active: true, posEnabled: true, posRole: 'superadmin', posChanged: true },
    admin: { email: 'mgr@example.test', owner: true },
    medusaEnabled: true,
    listRegisterStaff: async () => [],
    postMedusa: async () => ({}),
    hashPin,
    store,
  });
  assert.equal(badRole.status, 400);

  // Non-owner manager cannot grant Owner role.
  const nonOwnerGrant = await executeStaffSave({
    body: { id, name: 'Claire B.', email: '', pin: '2468', active: true, posEnabled: true, posRole: 'owner', posChanged: true },
    admin: { email: 'mgr@example.test', owner: false },
    medusaEnabled: true,
    listRegisterStaff: async () => [],
    postMedusa: async () => ({}),
    hashPin,
    store,
  });
  assert.equal(nonOwnerGrant.status, 403);
});

test('executeStaffAvatar enforces auth, owner lock, payload validation, clear, and Medusa errors', async () => {
  const validData = 'A'.repeat(200);
  const baseDeps = {
    admin: { email: 'mgr@example.test', role: 'manager', owner: false },
    medusaEnabled: true,
    listRegisterStaff: async () => [
      { id: 'rs_assoc', role: 'associate' },
      { id: 'rs_owner', role: 'owner' },
    ],
    postMedusa: async () => ({ staff: { id: 'rs_assoc', avatar_url: 'https://imagedelivery.net/x/y/w=256', has_custom_avatar: true } }),
  };

  // Non-manager gets 403
  const nonMgr = await executeStaffAvatar({
    ...baseDeps,
    admin: { email: 'kiosk@example.test', role: 'kiosk', owner: false },
    body: { registerStaffId: 'rs_assoc', photo: { type: 'image/jpeg', data: validData } },
  });
  assert.equal(nonMgr.status, 403);

  // Medusa disconnected gets 503
  const noMedusa = await executeStaffAvatar({
    ...baseDeps,
    medusaEnabled: false,
    body: { registerStaffId: 'rs_assoc', photo: { type: 'image/jpeg', data: validData } },
  });
  assert.equal(noMedusa.status, 503);

  // Non-owner editing an owner gets 403
  const ownerLocked = await executeStaffAvatar({
    ...baseDeps,
    body: { registerStaffId: 'rs_owner', photo: { type: 'image/jpeg', data: validData } },
  });
  assert.equal(ownerLocked.status, 403);

  // Owner editing an owner succeeds
  const calls = [];
  const ownerOk = await executeStaffAvatar({
    ...baseDeps,
    admin: { email: 'owner@example.test', role: 'manager', owner: true },
    body: { registerStaffId: 'rs_owner', photo: { type: 'image/jpeg', data: validData } },
    postMedusa: async (path, payload) => {
      calls.push({ path, payload });
      return { staff: { id: 'rs_owner', has_custom_avatar: true } };
    },
  });
  assert.equal(ownerOk.status, 200);
  assert.equal(calls[0].path, 'register-staff/rs_owner/avatar');
  assert.equal(calls[0].payload.acted_by, 'owner@example.test');

  // Wrong MIME type gets 400
  const badType = await executeStaffAvatar({
    ...baseDeps,
    body: { registerStaffId: 'rs_assoc', photo: { type: 'image/gif', data: validData } },
  });
  assert.equal(badType.status, 400);

  // Oversized or invalid base64 gets 400
  const oversized = await executeStaffAvatar({
    ...baseDeps,
    body: { registerStaffId: 'rs_assoc', photo: { type: 'image/jpeg', data: 'A'.repeat(MAX_AVATAR_BASE64_CHARS + 1) } },
  });
  assert.equal(oversized.status, 400);

  const badBase64 = await executeStaffAvatar({
    ...baseDeps,
    body: { registerStaffId: 'rs_assoc', photo: { type: 'image/jpeg', data: 'not!base64?'.repeat(20) } },
  });
  assert.equal(badBase64.status, 400);

  // Clear passes through cleanly
  const clearCalls = [];
  const cleared = await executeStaffAvatar({
    ...baseDeps,
    body: { registerStaffId: 'rs_assoc', clear: true },
    postMedusa: async (path, payload) => {
      clearCalls.push({ path, payload });
      return { staff: { id: 'rs_assoc', avatar_url: null, has_custom_avatar: false } };
    },
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual(clearCalls[0], {
    path: 'register-staff/rs_assoc/avatar',
    payload: { clear: true, acted_by: 'mgr@example.test' },
  });

  // MedusaProblem status passes through
  const medusaErr = await executeStaffAvatar({
    ...baseDeps,
    body: { registerStaffId: 'rs_assoc', photo: { type: 'image/jpeg', data: validData } },
    postMedusa: async () => {
      const err = new Error('Photo storage not configured');
      err.status = 503;
      throw err;
    },
  });
  assert.equal(medusaErr.status, 503);
  assert.equal(medusaErr.body.error, 'Photo storage not configured');
});
