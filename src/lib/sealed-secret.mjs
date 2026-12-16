/**
 * Seals a secret before it reaches D1 (AES-GCM, with a key of 32 random bytes in base64 from
 * `openssl rand -base64 32`), so a database leak alone opens nothing. `context`, when given,
 * is bound in: a value sealed for one row won't open for another. Gusto tokens and vendors'
 * portal passwords both use it, each with its own key.
 */
const ALGORITHM = 'AES-GCM';
const VERSION = 'v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

function keyBytes(base64Key) {
  try {
    return fromBase64(base64Key ?? '');
  } catch {
    return new Uint8Array();
  }
}

export const keyIsUsable = (base64Key) => keyBytes(base64Key).length === 32;

async function importKey(base64Key, keyName) {
  const raw = keyBytes(base64Key);
  if (raw.length !== 32) throw new Error(`${keyName} must be 32 random bytes in base64`);
  return crypto.subtle.importKey('raw', raw, ALGORITHM, false, ['encrypt', 'decrypt']);
}

const params = (iv, context) =>
  context == null ? { name: ALGORITHM, iv } : { name: ALGORITHM, iv, additionalData: encoder.encode(context) };

export async function seal(plain, base64Key, { keyName, context } = {}) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(params(iv, context), await importKey(base64Key, keyName), encoder.encode(plain));
  return [VERSION, toBase64(iv), toBase64(new Uint8Array(sealed))].join('.');
}

/** Throws if the value was tampered with, belongs to another context, or the key is wrong. */
export async function open(sealed, base64Key, { keyName, context, what = 'secret' } = {}) {
  const [version, iv, data] = String(sealed).split('.');
  if (version !== VERSION || !iv || !data) throw new Error(`Unreadable ${what}`);
  const plain = await crypto.subtle.decrypt(params(fromBase64(iv), context), await importKey(base64Key, keyName), fromBase64(data));
  return decoder.decode(plain);
}
