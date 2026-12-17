/**
 * Pure Staff PIN helpers shared by admin.sunnyandranney.com's routes, pages,
 * and unit tests. Keeps Medusa sync rules, role permissions, and route patterns
 * in one place.
 */

export const STAFF_MEDUSA_PATH =
  /^register-staff(\/(directory|[A-Za-z0-9_\-]+(\/(pin|role|deactivate|avatar))?))?\/?$/;

export const REGISTER_PIN_RE = /^\d{4}$/;
export const REGISTER_STAFF_ID_RE = /^[A-Za-z0-9_\-]+$/;

export const REGISTER_ROLES = /** @type {const} */ (['associate', 'manager', 'owner']);

/** @type {Record<'associate' | 'manager' | 'owner', string>} */
export const ROLE_LABELS = {
  associate: 'Associate',
  manager: 'Manager',
  owner: 'Owner',
};

/** @param {unknown} value */
export function isRegisterRole(value) {
  return typeof value === 'string' && REGISTER_ROLES.includes(/** @type {any} */ (value));
}

/** @param {unknown} value */
export function isRegisterStaffId(value) {
  return typeof value === 'string' && REGISTER_STAFF_ID_RE.test(value);
}

/**
 * Decides the exact Medusa register-staff calls needed for a Staff save,
 * enforcing active-row handling, 4-digit PIN requirements, and owner-only role checks.
 *
 * @param {{
 *   existing?: { id: string; staff_id: string; display_name: string; role: string; active: boolean; has_pin: boolean } | null;
 *   wantPos: boolean;
 *   staffId: string;
 *   displayName: string;
 *   role: 'associate' | 'manager' | 'owner';
 *   pin: string;
 *   isOwner: boolean;
 *   actor: string;
 * }} input
 * @returns {{ ok: true; ops: Array<{ path: string; body: Record<string, unknown> }> } | { ok: false; status: number; error: string }}
 */
export function planRegisterStaffSync(input) {
  const activeExisting = input.existing && input.existing.active ? input.existing : null;
  const currentIsOwner = activeExisting?.role === 'owner';

  if (input.wantPos && input.role === 'owner' && !input.isOwner && !currentIsOwner) {
    return { ok: false, status: 403, error: 'Only the store owner can assign the Owner role.' };
  }
  if (currentIsOwner && !input.isOwner) {
    if (!input.wantPos || input.role !== 'owner') {
      return { ok: false, status: 403, error: 'Only the store owner can change or remove an Owner.' };
    }
  }

  if (input.wantPos) {
    const needsPin = !activeExisting || !activeExisting.has_pin;
    if (needsPin && !input.pin) {
      return { ok: false, status: 400, error: 'Enter a 4-digit PIN to turn on POS and Warehouse access.' };
    }
    if (input.pin && !REGISTER_PIN_RE.test(input.pin)) {
      return { ok: false, status: 400, error: 'PIN must be 4 digits for POS and Warehouse.' };
    }

    if (!activeExisting) {
      return {
        ok: true,
        ops: [
          {
            path: 'register-staff',
            body: {
              staff_id: input.staffId,
              display_name: input.displayName,
              role: input.role,
              ...(input.pin ? { pin: input.pin } : {}),
              acted_by: input.actor,
            },
          },
        ],
      };
    }

    /** @type {Array<{ path: string; body: Record<string, unknown> }>} */
    const ops = [];
    const nameChanged = activeExisting.display_name !== input.displayName;
    const roleChanged = activeExisting.role !== input.role;
    if (nameChanged || roleChanged) {
      ops.push({
        path: `register-staff/${activeExisting.id}`,
        body: {
          ...(nameChanged ? { display_name: input.displayName } : {}),
          ...(roleChanged ? { role: input.role } : {}),
          acted_by: input.actor,
        },
      });
    }
    if (input.pin) {
      ops.push({
        path: `register-staff/${activeExisting.id}/pin`,
        body: { pin: input.pin, acted_by: input.actor },
      });
    }
    return { ok: true, ops };
  }

  if (activeExisting) {
    return {
      ok: true,
      ops: [
        {
          path: `register-staff/${activeExisting.id}/deactivate`,
          body: { acted_by: input.actor },
        },
      ],
    };
  }

  return { ok: true, ops: [] };
}

/**
 * Checks whether a non-owner manager is allowed to modify a POS-only staff record.
 *
 * @param {{ action: 'pin' | 'role' | 'deactivate'; existingRole?: string | null; nextRole?: string | null; isOwner: boolean }} input
 */
export function checkRegisterStaffPermission(input) {
  if (input.isOwner) return { ok: true };
  if (input.nextRole === 'owner') {
    return { ok: false, status: 403, error: 'Only the store owner can assign the Owner role.' };
  }
  if (input.existingRole === 'owner') {
    return { ok: false, status: 403, error: 'Only the store owner can change or remove an Owner.' };
  }
  return { ok: true };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CLOCK_PIN_RE = /^\d{4,8}$/;

/**
 * Full Staff save workflow (used by POST /api/admin/staff and unit-tested directly
 * against in-memory D1 + mocked Medusa): validates inputs, skips Medusa when POS
 * didn't change, and rolls back D1 if any Medusa call fails so D1 and Medusa never drift.
 *
 * @param {{
 *   body: Record<string, unknown>;
 *   admin: { email: string; owner?: boolean };
 *   medusaEnabled: boolean;
 *   listRegisterStaff: () => Promise<Array<{ id: string; staff_id: string; display_name: string; role: string; active: boolean; has_pin: boolean }>>;
 *   postMedusa: (path: string, body: Record<string, unknown>) => Promise<unknown>;
 *   hashPin: (pin: string) => Promise<{ hash: string; salt: string }>;
 *   store: {
 *     getStaff: (id: string) => Promise<any>;
 *     createStaff: (input: any) => Promise<string>;
 *     updateStaff: (id: string, input: any) => Promise<boolean>;
 *     deleteStaff: (id: string) => Promise<void>;
 *     restoreStaff: (previous: any) => Promise<void>;
 *   };
 * }} deps
 * @returns {Promise<{ status: number; body: Record<string, unknown> }>}
 */
export async function executeStaffSave(deps) {
  const { body, admin, medusaEnabled, listRegisterStaff, postMedusa, hashPin, store } = deps;
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
  const hasPosField = typeof body.posEnabled === 'boolean';
  const posEnabled = body.posEnabled === true;

  /** @type {'associate' | 'manager' | 'owner'} */
  let posRole = 'associate';
  if (body.posRole !== undefined) {
    if (!isRegisterRole(body.posRole)) {
      return { status: 400, body: { error: 'Choose Associate, Manager, or Owner.' } };
    }
    posRole = /** @type {'associate' | 'manager' | 'owner'} */ (body.posRole);
  }

  if (!name) return { status: 400, body: { error: 'Name is required.' } };
  if (rawEmail && !EMAIL_RE.test(rawEmail)) {
    return { status: 400, body: { error: 'That email does not look right.' } };
  }

  const isEditing = typeof body.id === 'string';
  const active = isEditing ? body.active === true : true;
  const wantPos = hasPosField && posEnabled && active;
  const posChanged = body.posChanged !== false;
  const syncPos = hasPosField && posChanged && medusaEnabled;

  if (rawPin && !wantPos && !CLOCK_PIN_RE.test(rawPin)) {
    return { status: 400, body: { error: 'PIN must be 4 to 8 digits.' } };
  }

  let previousRow = null;
  if (isEditing) {
    previousRow = await store.getStaff(/** @type {string} */ (body.id));
    if (!previousRow) return { status: 404, body: { error: 'Employee not found.' } };
  }

  let existingRegister = null;
  if (syncPos) {
    let list;
    try {
      list = await listRegisterStaff();
    } catch (err) {
      const status = typeof /** @type {any} */ (err)?.status === 'number' ? /** @type {any} */ (err).status : 502;
      const message = err instanceof Error ? err.message : 'Medusa could not be reached.';
      return { status, body: { error: message } };
    }
    if (isEditing) {
      existingRegister = list.find((s) => s.staff_id === body.id) ?? null;
    }

    const preflight = planRegisterStaffSync({
      existing: existingRegister,
      wantPos,
      staffId: isEditing ? /** @type {string} */ (body.id) : 'pending',
      displayName: name,
      role: posRole,
      pin: rawPin,
      isOwner: Boolean(admin.owner),
      actor: admin.email,
    });
    if (!preflight.ok) {
      return { status: preflight.status, body: { error: preflight.error } };
    }
  }

  const pin = rawPin ? await hashPin(rawPin) : null;
  const email = rawEmail || null;
  const overtimeEligible = body.overtimeEligible === true;

  let staffId;
  if (isEditing) {
    staffId = /** @type {string} */ (body.id);
    const ok = await store.updateStaff(staffId, {
      name,
      email,
      overtimeEligible,
      active,
      storeStaff: body.storeStaff === true,
      pin,
    });
    if (!ok) return { status: 404, body: { error: 'Employee not found.' } };
  } else {
    staffId = await store.createStaff({ name, email, overtimeEligible, pin });
  }

  if (syncPos) {
    const plan = planRegisterStaffSync({
      existing: existingRegister,
      wantPos,
      staffId,
      displayName: name,
      role: posRole,
      pin: rawPin,
      isOwner: Boolean(admin.owner),
      actor: admin.email,
    });
    if (!plan.ok) {
      await rollback();
      return { status: plan.status, body: { error: plan.error } };
    }
    try {
      for (const op of plan.ops) {
        await postMedusa(op.path, op.body);
      }
    } catch (err) {
      await rollback();
      const status = typeof /** @type {any} */ (err)?.status === 'number' ? /** @type {any} */ (err).status : 502;
      const message = err instanceof Error ? err.message : 'Medusa could not be reached.';
      return { status, body: { error: message } };
    }
  }

  return { status: 200, body: { ok: true, id: staffId } };

  async function rollback() {
    try {
      if (isEditing && previousRow) {
        await store.restoreStaff(previousRow);
      } else if (!isEditing) {
        await store.deleteStaff(staffId);
      }
    } catch (rollbackErr) {
      console.error('[staff save] D1 rollback failed:', rollbackErr);
    }
  }
}

export const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg']);
export const MAX_AVATAR_BASE64_CHARS = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 64;

/**
 * Validates and dispatches a staff avatar upload or clear request to Medusa.
 * Keeps owner-lock checks, payload validation, and Medusa error propagation unit-testable.
 *
 * @param {{
 *   body: Record<string, unknown> | null;
 *   admin: { email: string; role?: string; owner?: boolean };
 *   medusaEnabled: boolean;
 *   listRegisterStaff: () => Promise<Array<{ id: string; role: string }>>;
 *   postMedusa: (path: string, body: Record<string, unknown>) => Promise<{ staff?: Record<string, unknown> | null }>;
 * }} deps
 * @returns {Promise<{ status: number; body: Record<string, unknown> }>}
 */
export async function executeStaffAvatar(deps) {
  const { body, admin, medusaEnabled, listRegisterStaff, postMedusa } = deps;
  if (admin.role && admin.role !== 'manager') {
    return { status: 403, body: { error: 'Not authorized' } };
  }
  if (!medusaEnabled) {
    return { status: 503, body: { error: 'Photo uploads need Medusa connected.' } };
  }
  if (!body || typeof body !== 'object') {
    return { status: 400, body: { error: 'Invalid request.' } };
  }

  const registerStaffId = typeof body.registerStaffId === 'string' ? body.registerStaffId.trim() : '';
  if (!isRegisterStaffId(registerStaffId)) {
    return { status: 400, body: { error: 'Invalid staff ID.' } };
  }

  const clear = body.clear === true;
  const photo = /** @type {{ type?: unknown; data?: unknown } | undefined} */ (body.photo);
  if (!clear) {
    if (!photo || typeof photo.type !== 'string' || !ALLOWED_AVATAR_TYPES.has(photo.type)) {
      return { status: 400, body: { error: 'Choose a JPEG photo.' } };
    }
    if (
      typeof photo.data !== 'string' ||
      photo.data.length < 100 ||
      photo.data.length > MAX_AVATAR_BASE64_CHARS ||
      !/^[A-Za-z0-9+/]+=*$/.test(photo.data)
    ) {
      return { status: 400, body: { error: 'Photo must be a valid image under 2 MB.' } };
    }
  }

  const isOwner = Boolean(admin.owner);
  try {
    if (!isOwner) {
      const list = await listRegisterStaff();
      const existingRole = list.find((s) => s.id === registerStaffId)?.role ?? null;
      const perm = checkRegisterStaffPermission({ action: 'pin', existingRole, isOwner });
      if (!perm.ok) return { status: perm.status, body: { error: perm.error } };
    }

    const res = await postMedusa(
      `register-staff/${registerStaffId}/avatar`,
      clear
        ? { clear: true, acted_by: admin.email }
        : { photo: { type: photo.type, data: photo.data }, acted_by: admin.email },
    );
    return { status: 200, body: { ok: true, staff: res?.staff ?? null } };
  } catch (err) {
    const status = typeof /** @type {any} */ (err)?.status === 'number' ? /** @type {any} */ (err).status : 502;
    const message = err instanceof Error ? err.message : 'Medusa could not be reached.';
    return { status, body: { error: message } };
  }
}
