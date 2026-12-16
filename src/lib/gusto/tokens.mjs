/**
 * Encrypts Gusto tokens before they reach D1, using GUSTO_TOKEN_KEY: 32 random
 * bytes in base64, from `openssl rand -base64 32`. A database leak alone then
 * gives nobody access to payroll.
 */
import { open, seal } from '../sealed-secret.mjs';

const options = { keyName: 'GUSTO_TOKEN_KEY', what: 'Gusto token' };

export const encryptToken = (plain, base64Key) => seal(plain, base64Key, options);

/** Throws if the value was tampered with or the key is wrong. */
export const decryptToken = (sealed, base64Key) => open(sealed, base64Key, options);
