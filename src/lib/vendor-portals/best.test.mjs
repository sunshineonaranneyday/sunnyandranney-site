import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNews, testBestLogin } from './best.mjs';
import { loginTestFor, PORTAL_CODES } from './index.mjs';
import { PortalError, portalSession } from './session.mjs';

// Trimmed from Best's real pages (December 2026): the menu every page repeats, then the news.
const MENU = `<a href="/bcservice/logoff.do?type=x">LOG OFF</a><a href="shop.do?option=initial">NEWS</a>
  <a href="shop.do?option=initial">PROD/FAB INQ.</a><a href="javascript:gotoURL(414)">IMAGE BANK</a>`;
const NEWS = `<html><body>${MENU}<b>Current Dealer News</b>
  <a href="news.do?action=c">Contact Us...</a><a href="news.do?action=s">Support</a>
  <a href="news.do?action=detail&amp;id=1">EAST COAST Fuel Surcharge for 12/15/26 - 12/21/26 is 50.5%</a>
  <a href="news.do?action=detail&amp;id=2">Temporarily Turned Off Models</a>
  <a href="news.do?action=detail&amp;id=3">Temporarily Turned Off Fabric/Bundles</a>
  <a href="news.do?action=detail&amp;id=4">Dropped Models High Point Fall 2026</a>
  <a href="/bcservice/x">BEST CHAIRS HOME</a><a href="/bcservice/h">HELP</a></body></html>`;
const LOGIN = `<form name="logonForm" method="post" action="/bcservice/dealerLogon.do">
  <input type="text" name="userid_login"><input type="password" name="password"></form>`;

/** A stand-in for besthf.com: a session cookie on the login page, then the form. */
function fakeBest({ accept, landing = null, news = NEWS }) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, cookie: init.headers.Cookie ?? null });
    if (init.method === 'GET' && url.includes('action=initial')) {
      return new Response(LOGIN, { headers: { 'Set-Cookie': 'JSESSIONID=abc; Path=/bcservice' } });
    }
    if (init.method === 'POST') {
      const form = new URLSearchParams(init.body);
      const ok = accept(form) && init.headers.Cookie === 'JSESSIONID=abc';
      if (!ok) return new Response(LOGIN);
      if (landing) return new Response(landing);
      return new Response(null, { status: 302, headers: { Location: '/bcservice/news.do?action=headlines&newsType=DL' } });
    }
    return new Response(news);
  };
  return { fetchFn, calls };
}

test('reads the news headlines and leaves out the menu and contact links', () => {
  assert.deepEqual(readNews(NEWS), [
    'EAST COAST Fuel Surcharge for 12/15/26 - 12/21/26 is 50.5%',
    'Temporarily Turned Off Models',
    'Temporarily Turned Off Fabric/Bundles',
    'Dropped Models High Point Fall 2026',
  ]);
});

test('signs in the way the form does, uppercased, and keeps the session cookie', async () => {
  const best = fakeBest({ accept: (form) => form.get('userid_login') === 'SUNNY' && form.get('password') === 'SECRET1' });
  const result = await testBestLogin({ username: 'sunny', password: 'Secret1' }, best.fetchFn);
  assert.equal(result.items.length, 4);
  const post = best.calls.find((c) => c.method === 'POST');
  assert.equal(new URLSearchParams(post.body).get('action'), 'headlines');
  assert.equal(best.calls.at(-1).cookie, 'JSESSIONID=abc');
});

test('says plainly when Best refuses the login', async () => {
  const best = fakeBest({ accept: () => false });
  await assert.rejects(testBestLogin({ username: 'sunny', password: 'wrong' }, best.fetchFn), /didn’t accept this username and password/);
});

test('every listed portal has a test, and other codes have none', () => {
  assert.ok(PORTAL_CODES.length > 0);
  for (const code of PORTAL_CODES) assert.equal(typeof loginTestFor(code), 'function');
  assert.equal(loginTestFor('BHF'), testBestLogin);
  assert.equal(loginTestFor('ZZZ'), null);
  assert.equal(loginTestFor('toString'), null);
  assert.equal(loginTestFor(null), null);
});

const accept = () => true;
const login = { username: 'sunny', password: 'pw' };

test('a signed-in page that isn’t the news sends it to the news page', async () => {
  const best = fakeBest({ accept, landing: `<html>${MENU}<p>Shopping cart</p></html>` });
  const result = await testBestLogin(login, best.fetchFn);
  assert.equal(result.items.length, 4);
  assert.match(best.calls.at(-1).url, /news\.do\?action=headlines/);
});

test('a page it doesn’t know after signing in is said plainly', async () => {
  const best = fakeBest({ accept, landing: '<html><p>Scheduled maintenance</p></html>' });
  await assert.rejects(testBestLogin(login, best.fetchFn), (err) => err instanceof PortalError && /can’t read/.test(err.message));
});

test('a news page without its heading is a changed page, not news', async () => {
  const best = fakeBest({ accept, news: `<html>${MENU}<a href="x">Something</a></html>` });
  await assert.rejects(testBestLogin(login, best.fetchFn), (err) => err instanceof PortalError && /news page has changed/.test(err.message));
});

test('a portal error, a dead network and a hang each fail cleanly', async () => {
  await assert.rejects(testBestLogin(login, async () => new Response('down', { status: 503 })), (err) => err instanceof PortalError && /503/.test(err.message));
  await assert.rejects(testBestLogin(login, async () => { throw new TypeError('fetch failed'); }), (err) => !(err instanceof PortalError));
  // AbortSignal.timeout doesn't hold Node open, so the stand-in holds it until the abort lands.
  const hang = (_url, init) =>
    new Promise((_, reject) => {
      const hold = setTimeout(() => reject(new Error('the timeout never fired')), 2000);
      init.signal.addEventListener('abort', () => {
        clearTimeout(hold);
        reject(init.signal.reason);
      });
    });
  await assert.rejects(portalSession(hang, { name: 'Best’s portal', timeoutMs: 20 }).page('https://www.besthf.com/x'), (err) => err instanceof PortalError && /didn’t answer/.test(err.message));
});

test('redirects stay on the portal and can’t loop forever', async () => {
  const away = async () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/steal' } });
  await assert.rejects(portalSession(away).page('https://www.besthf.com/x'), (err) => err instanceof PortalError && /elsewhere\.example/.test(err.message));
  const loop = async () => new Response(null, { status: 302, headers: { Location: '/bcservice/again' } });
  await assert.rejects(portalSession(loop).page('https://www.besthf.com/x'), (err) => err instanceof PortalError && /circles/.test(err.message));
});
