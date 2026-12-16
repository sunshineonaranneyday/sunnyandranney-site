/**
 * Compares a secret someone sent with the one the site holds, in time that doesn't depend
 * on where they differ, so the wait can't be used to guess it a character at a time.
 * Missing or empty on either side is never a match.
 * @param {string | null | undefined} given
 * @param {string | null | undefined} held
 */
export function sameSecret(given, held) {
  if (!given || !held) return false;
  const left = new TextEncoder().encode(given);
  const right = new TextEncoder().encode(held);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}
