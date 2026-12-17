/**
 * A signed-in visit to a dealer portal: the cookies the portal sets, carried from page to
 * page, with redirects followed by hand so no cookie set along the way is lost. A visit stays
 * on the host it started on, so a portal's session cookie is never sent anywhere else.
 * Nothing here keeps the cookies after the visit or writes them anywhere.
 */
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) SunnyAndRanneyAdmin/1.0';
const MAX_REDIRECTS = 5;
const PAGE_TIMEOUT_MS = 15_000;

/** A problem worded for a manager. Anything else that goes wrong is shown as "couldn't be reached". */
export class PortalError extends Error {}

export function portalSession(fetchFn = fetch, { name = 'The portal', timeoutMs = PAGE_TIMEOUT_MS } = {}) {
  const cookies = new Map();
  let home = null;

  const keep = (response) => {
    const set = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const line of set) {
      const [pair] = line.split(';');
      const at = pair.indexOf('=');
      if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
  };

  /** Fetches a page with the visit's cookies and returns its final URL and HTML. */
  async function page(url, { form } = {}) {
    let target = new URL(url);
    home ??= target.host;
    let init = form
      ? { method: 'POST', body: new URLSearchParams(form).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      : { method: 'GET' };
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (target.host !== home) throw new PortalError(`${name} sent the sign-in somewhere else (${target.host}), so it stopped there.`);
      const headers = { 'User-Agent': USER_AGENT, ...(init.headers ?? {}) };
      if (cookies.size) headers.Cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join('; ');
      let response;
      try {
        response = await fetchFn(target.toString(), { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        if (err?.name === 'TimeoutError') throw new PortalError(`${name} didn’t answer in ${Math.round(timeoutMs / 1000)} seconds.`);
        throw err;
      }
      keep(response);
      const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!next) {
        if (!response.ok) throw new PortalError(`${name} is having trouble right now (it answered ${response.status}). Try again in a few minutes.`);
        return { url: target.toString(), html: await response.text() };
      }
      target = new URL(next, target);
      init = { method: 'GET' };
    }
    throw new PortalError(`${name} kept sending the sign-in around in circles.`);
  }

  return { page };
}

/** The visible text of a bit of HTML, with entities a portal commonly uses turned back. */
export const textOf = (html) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
