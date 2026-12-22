/**
 * Medusa asks for a vendor's dealer portal login at the moment it reads that vendor
 * (sunnyandranney-medusa: apps/backend/src/lib/vendors/logins.ts), so a password changes on
 * Admin > Vendors alone. Medusa proves itself with VENDOR_LOGIN_READ_KEY, the same random
 * value set once here and in Medusa Cloud (`openssl rand -base64 32`). The answer is the
 * one place a password leaves the admin; nothing else ever sends one.
 */
import { loginKeyConfigured, openPassword } from './vendor-logins.mjs';

/** The read key must be long enough that guessing it is hopeless. */
const readKeyConfigured = (env) => typeof env?.VENDOR_LOGIN_READ_KEY === 'string' && env.VENDOR_LOGIN_READ_KEY.trim().length >= 32;

/** Compares in time that doesn't depend on where the two differ. */
async function sameSecret(given, expected) {
  const encode = (text) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const [a, b] = await Promise.all([encode(given), encode(expected)]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Whether a request carries Medusa's read key (the same key proves Medusa to every route it calls here). */
export async function medusaIsAsking(authorization, env) {
  if (!readKeyConfigured(env)) return false;
  const given = /^Bearer (.+)$/.exec(authorization ?? '')?.[1]?.trim() ?? '';
  return Boolean(given) && (await sameSecret(given, env.VENDOR_LOGIN_READ_KEY.trim()));
}

/**
 * The answer to Medusa's request, as { status, body }: 200 with the username and password,
 * 404 { saved: false } when the vendor has no password saved, 401 for a missing or wrong key,
 * 409 when the saved password can't be opened, 503 until the keys are set. A database that
 * fails throws, for the route's 500: it isn't a reason to retype a password.
 * @param {{ authorization: string | null, body: unknown, env: Record<string, unknown>, db: unknown }} request
 */
export async function answerLoginRequest({ authorization, body, env, db }) {
  if (!readKeyConfigured(env) || !loginKeyConfigured(env)) {
    return { status: 503, body: { error: 'Vendor logins can’t be read until VENDOR_LOGIN_READ_KEY and VENDOR_LOGIN_KEY are set.' } };
  }
  if (!(await medusaIsAsking(authorization, env))) return { status: 401, body: { error: 'Not authorized' } };
  const vendorId = typeof body?.vendor_id === 'string' ? body.vendor_id.trim() : '';
  if (!vendorId) return { status: 400, body: { error: 'Which vendor?' } };
  const row = await db
    .prepare('SELECT vendor_id, username, password_sealed FROM vendor_logins WHERE vendor_id = ?')
    .bind(vendorId)
    .first();
  if (!row?.password_sealed) {
    return { status: 404, body: { saved: false, error: 'No password is saved for this vendor on Admin > Vendors.' } };
  }
  let password;
  try {
    password = await openPassword(row.password_sealed, row.vendor_id, env.VENDOR_LOGIN_KEY);
  } catch {
    return { status: 409, body: { error: 'The saved password can’t be opened. Type it again on Admin > Vendors and Save.' } };
  }
  return { status: 200, body: { username: row.username, password } };
}
