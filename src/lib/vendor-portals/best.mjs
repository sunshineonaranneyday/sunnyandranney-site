/**
 * Best Home Furnishings' dealer portal (besthf.com/bcservice). Signing in is one plain form
 * with no CAPTCHA; the form uppercases the username and password before it sends them, so
 * this does too. A dealer lands on Current News, which carries the weekly fuel surcharges
 * and the lists the store checks for stock: Temporarily Turned Off Models, Temporarily
 * Turned Off Fabric/Bundles, and each High Point Market's dropped models and covers.
 */
import { PortalError, portalSession, textOf } from './session.mjs';

export const BEST_PORTAL = 'https://www.besthf.com/bcservice/';
const LOGIN_PAGE = `${BEST_PORTAL}dealerLogon.do?action=initial`;
const LOGIN_POST = `${BEST_PORTAL}dealerLogon.do`;
const NEWS_PAGE = `${BEST_PORTAL}news.do?action=headlines&newsType=DL`;

/** The headline that opens the news, and the footer that ends it, on every visit seen. */
const NEWS_START = /Current Dealer News/i;
const NEWS_END = /BEST CHAIRS HOME/i;
/** The contact links Best puts at the top of the news, which aren't news. */
const CONTACT_LINKS = new Set(['Contact Us...', 'Advertising', 'Credit/Accts. Receivable', 'Support']);

const signedIn = (html) => /logoff\.do/i.test(html);
const askingToSignIn = (html) => /name="userid_login"/i.test(html);

/** The headlines on Current News, in the portal's order: the links between its heading and footer. */
export function readNews(html) {
  const start = html.search(NEWS_START);
  if (start < 0) throw new PortalError('Signed in, but Best’s news page has changed, so its news can’t be read.');
  const rest = html.slice(start);
  const end = rest.search(NEWS_END);
  const body = end >= 0 ? rest.slice(0, end) : rest;
  const items = [];
  for (const match of body.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = textOf(match[1]);
    if (title && !CONTACT_LINKS.has(title) && !items.includes(title)) items.push(title);
  }
  return items;
}

/** Signs in and reads Current News. Throws a PortalError a manager can read when it can't. */
export async function testBestLogin({ username, password }, fetchFn = fetch) {
  const visit = portalSession(fetchFn, { name: 'Best’s portal' });
  await visit.page(LOGIN_PAGE);
  const landed = await visit.page(LOGIN_POST, {
    form: {
      action: 'headlines',
      mobileDevice: '',
      iDeviceOrAndroid: '',
      userid_login: username.toUpperCase(),
      password: password.toUpperCase(),
      submit: 'Login',
    },
  });
  if (!signedIn(landed.html)) {
    throw new PortalError(
      askingToSignIn(landed.html)
        ? 'Best didn’t accept this username and password.'
        : 'Best’s portal showed a page the admin can’t read. Sign in by hand to check it.',
    );
  }
  const news = NEWS_START.test(landed.html) ? landed : await visit.page(NEWS_PAGE);
  return { message: 'Signed in to Best’s dealer portal.', items: readNews(news.html) };
}
