/**
 * Sunshine on a Ranney Day's numbers on the store's About and home pages, read from SOARD's own site when this site
 * builds. SOARD publishes them at /stats.json from the same counts as its home page's numbers row (soard-site
 * src/pages/stats.json.ts), so the store says what SOARD says (Peter, Dec 1 2026: "the stats on the page should
 * match from the sunshine on a ranney day repo/website", then "no patches, no guessing").
 *
 * No copy of the numbers lives here. Until Dec 1 2026 the pages read soard-site.pages.dev/api/stats.json, which went
 * behind Cloudflare Access ("Unauthorized"), and showed typed fallbacks (269+, 203+, 17,000+) for weeks without
 * anyone knowing. Now, if SOARD's numbers can't be read, the build says so and the pages leave those numbers out.
 * The store rebuilds whenever its products change and every night, so a new count on SOARD shows up with the next one.
 */

export const SOARD_STATS_URL = 'https://sunshineonaranneyday.com/stats.json';

const KEYS = ['roomMakeovers', 'childrenServed', 'yearsOfImpact'];

/**
 * SOARD's /stats.json body → { roomMakeovers, childrenServed, yearsOfImpact }, or null unless every one is a whole
 * number above 0.
 * @returns {{ roomMakeovers: number, childrenServed: number, yearsOfImpact: number } | null}
 */
export function parseSoardStats(body) {
  if (!body || typeof body !== 'object') return null;
  const out = {};
  for (const k of KEYS) {
    if (!Number.isInteger(body[k]) || body[k] <= 0) return null;
    out[k] = body[k];
  }
  return /** @type {any} */ (out);
}

/**
 * Read SOARD's numbers: a few tries, then null (with a warning in the build log), never a guess.
 * @param {typeof fetch} fetcher
 */
export async function readSoardStats(fetcher = fetch, { tries = 3, wait = 2000 } = {}) {
  let last = '';
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetcher(SOARD_STATS_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(String(res.status));
      const stats = parseSoardStats(await res.json());
      if (stats) return stats;
      last = "not SOARD's numbers";
    } catch (err) {
      last = String(err);
    }
    if (attempt < tries) await new Promise((r) => setTimeout(r, attempt * wait));
  }
  console.warn(`[soard-stats] couldn't read ${SOARD_STATS_URL} (${last}): its numbers are left off the About and home pages this build`);
  return null;
}

let once = null;
/** SOARD's numbers for this build, read once however many pages ask */
export function getSoardStats() {
  once ??= readSoardStats();
  return once;
}

/** 303 → "303+", 1204 → "1,204+", as SOARD writes them */
export const plus = (n) => `${n.toLocaleString('en-US')}+`;
