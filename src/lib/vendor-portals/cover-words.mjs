/** A Best cover number as the PO page takes it, for the browser and the server alike. */
const COVER = /^[0-9]{4,5}[A-Z]*$/;
const COVER_IN_WORDS = /(^|· )Cover [0-9]{4,5}[A-Z]*(?= |$)/;

/**
 * The line's vendor words with its cover set, the way Medusa reads a cover back off a PO line
 * ("Honey Birch · Cover 20122B"). Answers null when the cover isn't one of Best's numbers.
 */
export function withCover(words, cover) {
  const value = String(cover ?? '').trim().toUpperCase();
  if (!COVER.test(value)) return null;
  const text = String(words ?? '').trim();
  if (COVER_IN_WORDS.test(text)) return text.replace(COVER_IN_WORDS, `$1Cover ${value}`);
  return text ? `${text} · Cover ${value}` : `Cover ${value}`;
}
