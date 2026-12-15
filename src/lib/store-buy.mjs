/**
 * The "Bought at a store" page's sums and titles (src/pages/admin/receiving/store-buy.astro).
 * Medusa puts the store's code on the title too (POST purchasing/store-buys); the page shows it first.
 */

/** Base64 characters Medusa takes for one photo (its PHOTO_MAX_CHARS). */
export const PHOTO_MAX_CHARS = 1_400_000;

/** "$1,234.50", "12.99", "34" → cents; null for anything that isn't dollars and up to two cents. */
export function cents(text) {
  const clean = String(text ?? '').replace(/[$,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}

export const money = (c) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The store's code at the end, like the rest of the catalog: "Sherpa Throw - RSS", once. */
export function titled(words, code) {
  const clean = String(words ?? '').trim().replace(/\s+/g, ' ');
  if (!clean || !code) return clean;
  const end = clean.toUpperCase().replace(/\s+/g, '');
  const mark = String(code).toUpperCase();
  return end.endsWith(`-${mark}`) || end.endsWith(`–${mark}`) ? clean : `${clean} - ${code}`;
}

/** One line's margin words, or '' while it isn't filled in. A free one has no margin to show. */
export function marginWords(costCents, priceCents) {
  if (!costCents || !priceCents) return '';
  return `${(priceCents / costCents).toFixed(1)}× cost, ${Math.round(((priceCents - costCents) / priceCents) * 100)}% margin`;
}

/**
 * The receipt's totals from its lines [{ units, cost, price }] (cents; cost may be 0), counting
 * only lines filled in → { units, paid, sells }.
 */
export function sums(lines) {
  const out = { units: 0, paid: 0, sells: 0 };
  for (const { units, cost, price } of lines) {
    if (!Number.isInteger(units) || units < 1 || cost === null || !price) continue;
    out.units += units;
    out.paid += cost * units;
    out.sells += price * units;
  }
  return out;
}

export const sumWords = ({ units, paid, sells }) => (units ? `${units} item${units === 1 ? '' : 's'} · paid ${money(paid)} · sells for ${money(sells)}` : '');
