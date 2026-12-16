/**
 * The deploy coordinator's nightly calls to the website (its full sync,
 * src/pages/api/sync-products.ts, and its vendor portal check,
 * src/pages/api/vendor-portals-nightly.ts), built in one place so a test can hold it to
 * what the site accepts.
 *
 * It must say it carries JSON. Astro's cross-site check (security.checkOrigin)
 * refuses a POST with no Content-Type, or a form one, unless it comes from the site
 * itself: "Cross-site POST form submissions are forbidden". The first nightly call
 * sent only its secret header and would have been refused every night.
 * @param {string} url     the site's /api/sync-products/ or /api/vendor-portals-nightly/
 * @param {string} secret  the site's SYNC_SECRET (the coordinator's POKE_SECRET)
 * @returns {{ url: string, init: RequestInit }}
 */
export function nightlySyncRequest(url, secret) {
  return {
    url,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sync-secret': secret, 'user-agent': 'sunnyandranney-deploy-coordinator' },
      body: '{}',
    },
  };
}

/** Content types Astro's cross-site check treats as a form (or no type at all). */
export const FORM_LIKE = ['', 'application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

/**
 * The coordinator's night: each job the site offers (the full sync, the vendor portal check),
 * one after another. Each runs whether or not the one before it worked, and one with no URL
 * set is skipped with a note. Returns what failed, so the night can be marked failed.
 * @param {{ name: string, url: string | undefined }[]} jobs
 * @param {string} secret  the site's SYNC_SECRET (the coordinator's POKE_SECRET)
 * @param {typeof fetch} fetchFn
 * @param {{ log: (msg: string) => void, error: (msg: string, err?: unknown) => void }} out
 * @returns {Promise<string[]>} the failed jobs, as "name status"
 */
export async function runNightly(jobs, secret, fetchFn, out = console) {
  const failed = [];
  for (const job of jobs) {
    if (!job.url) {
      out.error(`[deploy-coordinator] Nightly ${job.name} skipped: its URL isn't set`);
      continue;
    }
    const { url, init } = nightlySyncRequest(job.url, secret);
    try {
      const res = await fetchFn(url, init);
      const body = await res.text();
      out.log(`[deploy-coordinator] Nightly ${job.name}: ${res.status} ${body.slice(0, 300)}`);
      if (!res.ok) failed.push(`${job.name} ${res.status}`);
    } catch (err) {
      out.error(`[deploy-coordinator] Nightly ${job.name} couldn't be reached`, err);
      failed.push(`${job.name} unreachable`);
    }
  }
  return failed;
}
