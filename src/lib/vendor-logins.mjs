/**
 * Vendors' dealer portal logins. A manager types them on Admin > Vendors; the password
 * is sealed with VENDOR_LOGIN_KEY (32 random bytes in base64, from `openssl rand -base64 32`)
 * before it reaches D1, so a database leak alone opens no portal. The admin only ever
 * reads back the username, whether a password is saved, and when the login last changed:
 * the password goes one way.
 * Staff who sign in by hand keep the password in the team's password manager; the
 * vendor checker (next) reads it here with loginsForChecker.
 */
import { keyIsUsable, open, seal } from './sealed-secret.mjs';

const KEY_NAME = 'VENDOR_LOGIN_KEY';

export const loginKeyConfigured = (env) => keyIsUsable(env?.VENDOR_LOGIN_KEY);

/** The vendor's id is bound in, so a sealed password copied onto another vendor won't open. */
export const sealPassword = (plain, vendorId, base64Key) => seal(plain, base64Key, { keyName: KEY_NAME, context: vendorId });

/** Throws if the value was tampered with, belongs to another vendor, or the key is wrong. */
export const openPassword = (sealed, vendorId, base64Key) =>
  open(sealed, base64Key, { keyName: KEY_NAME, context: vendorId, what: 'vendor password' });

/** What the admin may see: never the password, sealed or not. */
export async function listLogins(db) {
  const { results } = await db
    .prepare(
      `SELECT vendor_id, vendor_name, username, password_sealed IS NOT NULL AS has_password, updated_at, updated_by,
              checked_at, check_ok, check_note
       FROM vendor_logins ORDER BY vendor_name`,
    )
    .all();
  return results.map((row) => ({ ...row, has_password: Boolean(row.has_password), check_ok: row.check_ok == null ? null : Boolean(row.check_ok) }));
}

/**
 * How a vendor's portal check just went, for Admin > Vendors: ok with what the register now
 * shows, or the problem in plain words. Only for a vendor with a saved login.
 */
export async function recordCheck(db, vendorId, { ok, note }, now = new Date()) {
  await db
    .prepare('UPDATE vendor_logins SET checked_at = ?, check_ok = ?, check_note = ? WHERE vendor_id = ?')
    .bind(now.toISOString(), ok ? 1 : 0, String(note ?? '').slice(0, 500), String(vendorId ?? ''))
    .run();
}

/** A check is overdue when the nightly run hasn't reached the vendor in a day and a half. */
export const CHECK_OVERDUE_MS = 36 * 60 * 60 * 1000;

/**
 * The portals a manager should look at: a login with a password whose last check failed, or
 * that hasn't been checked in a day and a half. `portalCodes` maps vendor ids the admin can
 * check to their names.
 * @param {{ vendor_id: string, has_password: boolean, checked_at: string | null, check_ok: boolean | null, check_note: string | null }[]} logins
 * @param {Map<string, string>} portalVendors vendor id → name, for vendors whose portal the admin reads
 */
export function portalsToLookAt(logins, portalVendors, now = new Date()) {
  return logins
    .filter((l) => l.has_password && portalVendors.has(l.vendor_id))
    .flatMap((l) => {
      const name = portalVendors.get(l.vendor_id);
      if (!l.checked_at) return [{ vendor_id: l.vendor_id, name, problem: 'hasn’t been checked yet' }];
      if (l.check_ok === false) return [{ vendor_id: l.vendor_id, name, problem: l.check_note || 'its last check failed' }];
      if (now.getTime() - Date.parse(l.checked_at) > CHECK_OVERDUE_MS) return [{ vendor_id: l.vendor_id, name, problem: 'hasn’t been checked in over a day' }];
      return [];
    });
}

/**
 * Saves a vendor's login. A blank password keeps the one already saved, so a manager can
 * fix a username without retyping it. A username can be saved before its password: the
 * login then waits for a manager to type the password, and the checker skips it.
 * Returns an error to show the manager, or null.
 * @param {{ vendor_id?: unknown, vendor_name?: unknown, username?: unknown, password?: unknown }} input what the form sent, unchecked
 */
export async function saveLogin(db, key, input, by, now = new Date()) {
  const { vendor_id, vendor_name, username, password } = input ?? {};
  const id = typeof vendor_id === 'string' ? vendor_id.trim() : '';
  const name = typeof vendor_name === 'string' ? vendor_name.trim() : '';
  const user = typeof username === 'string' ? username.trim() : '';
  const pass = typeof password === 'string' ? password : '';
  if (!id || !name) return 'Which vendor is this login for?';
  if (!user) return 'The login needs a username.';
  if (user.length > 200 || pass.length > 200) return 'That’s longer than any portal login.';

  const existing = await db.prepare('SELECT password_sealed FROM vendor_logins WHERE vendor_id = ?').bind(id).first();
  const sealed = pass ? await sealPassword(pass, id, key) : (existing?.password_sealed ?? null);

  await db
    .prepare(
      `INSERT INTO vendor_logins (vendor_id, vendor_name, username, password_sealed, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(vendor_id) DO UPDATE SET vendor_name = excluded.vendor_name, username = excluded.username,
         password_sealed = excluded.password_sealed, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(id, name, user, sealed, now.toISOString(), by)
    .run();
  return null;
}

export async function removeLogin(db, vendorId) {
  await db.prepare('DELETE FROM vendor_logins WHERE vendor_id = ?').bind(String(vendorId ?? '')).run();
}

/** For the checker only: every login that has a password, opened. Never call this from a page. */
export async function loginsForChecker(db, key) {
  const { results } = await db
    .prepare(
      'SELECT vendor_id, vendor_name, username, password_sealed FROM vendor_logins WHERE password_sealed IS NOT NULL ORDER BY vendor_name',
    )
    .all();
  return Promise.all(
    results.map(async (row) => ({
      vendor_id: row.vendor_id,
      vendor_name: row.vendor_name,
      username: row.username,
      password: await openPassword(row.password_sealed, row.vendor_id, key),
    })),
  );
}

/** One vendor's login with its password opened, for a server-side portal visit; null if it has none yet. */
export async function loginFor(db, key, vendorId) {
  const row = await db
    .prepare('SELECT vendor_id, username, password_sealed FROM vendor_logins WHERE vendor_id = ?')
    .bind(String(vendorId ?? ''))
    .first();
  if (!row?.password_sealed) return null;
  return { username: row.username, password: await openPassword(row.password_sealed, row.vendor_id, key) };
}
