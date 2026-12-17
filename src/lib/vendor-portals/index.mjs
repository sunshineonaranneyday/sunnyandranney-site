/**
 * Which vendors' dealer portals the admin can sign in to, by the vendor's title code. Each
 * one's test signs in with the saved login and reads what the portal says about stock (for
 * Best: its news and its stock lists), so a manager knows the login works and sees the lists.
 * A portal with `registerLists` also says what the register should show from them.
 */
import { describeRegister, registerLists } from './best-lists.mjs';
import { testBestLogin } from './best.mjs';

const PORTALS = {
  BHF: { test: testBestLogin, registerLists, describeRegister },
};

export const PORTAL_CODES = Object.keys(PORTALS);

export const portalFor = (code) => (code && Object.hasOwn(PORTALS, code) ? PORTALS[code] : null);

export const loginTestFor = (code) => portalFor(code)?.test ?? null;

/**
 * The vendors the nightly run checks: active, with a portal the admin reads, and a saved
 * password.
 * @template {{ id: string, code: string | null, active: boolean }} V
 * @param {V[]} vendors
 * @param {{ vendor_id: string, has_password: boolean }[]} logins
 */
export function vendorsToCheck(vendors, logins) {
  const withPassword = new Set(logins.filter((l) => l.has_password).map((l) => l.vendor_id));
  return vendors.filter((v) => v.active && portalFor(v.code) && withPassword.has(v.id));
}
