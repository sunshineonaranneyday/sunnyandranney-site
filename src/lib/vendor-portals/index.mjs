/**
 * Which vendors' dealer portals the admin can sign in to, by the vendor's title code. Each
 * one's test signs in with the saved login and reads what the portal says about stock (for
 * Best: its news and its stock lists), so a manager knows the login works and sees the lists.
 */
import { testBestLogin } from './best.mjs';

const TESTS = {
  BHF: testBestLogin,
};

export const PORTAL_CODES = Object.keys(TESTS);

export const loginTestFor = (code) => (code && Object.hasOwn(TESTS, code) ? TESTS[code] : null);
