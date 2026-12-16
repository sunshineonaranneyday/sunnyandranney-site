/**
 * Which vendors' dealer portals the admin can sign in to, by the vendor's title code. Each
 * one's test signs in with the saved login and reads one page, so a manager knows the login
 * works before the vendor checker relies on it.
 */
import { testBestLogin } from './best.mjs';

const TESTS = {
  BHF: testBestLogin,
};

export const PORTAL_CODES = Object.keys(TESTS);

export const loginTestFor = (code) => (code && Object.hasOwn(TESTS, code) ? TESTS[code] : null);
