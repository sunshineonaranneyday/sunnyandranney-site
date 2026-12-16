import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DROPPED_COVERS, DROPPED_MODELS, FABRICS, MODELS } from './best-fixtures.mjs';
import { readNews, testBestLogin } from './best.mjs';
import { loginTestFor, PORTAL_CODES } from './index.mjs';
import { PortalError, portalSession } from './session.mjs';

// Trimmed from Best's real pages (December 2026): the menu every page repeats, then the news.
const MENU = `<a href="/bcservice/logoff.do?type=x">LOG OFF</a><a href="shop.do?option=initial">NEWS</a>
  <a href="shop.do?option=initial">PROD/FAB INQ.</a><a href="javascript:gotoURL(414)">IMAGE BANK</a>`;
const NEWS = `<html><body>${MENU}<b>Current Dealer News</b>
  <a href="news.do?action=c">Contact Us...</a><a href="news.do?action=s">Support</a>
  <a href="news.do?action=detail&amp;id=1">EAST COAST Fuel Surcharge for 12/15/26 - 12/21/26 is 50.5%</a>
  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=2">Temporarily Turned Off Models</a>
  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=3">Temporarily Turned Off Fabric/Bundles</a>
  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=4">Dropped Models High Point Fall 2026</a>
  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=5">Dropped Covers High Point Fall 2026</a>
  <a href="/bcservice/x">BEST CHAIRS HOME</a><a href="/bcservice/h">HELP</a></body></html>`;
const LOGIN = `<form name="logonForm" method="post" action="/bcservice/dealerLogon.do">
  <input type="text" name="userid_login"><input type="password" name="password"></form>`;

/** A stand-in for besthf.com: a session cookie on the login page, then the form. */
function fakeBest({ accept, landing = null, news = NEWS, lists = {} }) {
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
    const article = { 2: MODELS, 3: FABRICS, 4: DROPPED_MODELS, 5: DROPPED_COVERS }[new URL(url).searchParams.get('articleID')];
    const id = new URL(url).searchParams.get('articleID');
    if (lists[id] instanceof Response) return lists[id];
    if (article !== undefined || lists[id]) return new Response(lists[id] ?? article);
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
    'Dropped Covers High Point Fall 2026',
  ]);
});

test('signs in the way the form does, uppercased, and keeps the session cookie', async () => {
  const best = fakeBest({ accept: (form) => form.get('userid_login') === 'SUNNY' && form.get('password') === 'SECRET1' });
  const result = await testBestLogin({ username: 'sunny', password: 'Secret1' }, best.fetchFn);
  assert.deepEqual(result.items, ['EAST COAST Fuel Surcharge for 12/15/26 - 12/21/26 is 50.5%']);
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
  assert.deepEqual(result.items, ['EAST COAST Fuel Surcharge for 12/15/26 - 12/21/26 is 50.5%']);
  assert.ok(best.calls.some((c) => c.method === 'GET' && /news\.do\?action=headlines/.test(c.url)));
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

test('reads Best’s four stock lists from the news, each with a line for managers', async () => {
  const best = fakeBest({ accept: () => true });
  const result = await testBestLogin({ username: 'sunny', password: 'pw' }, best.fetchFn);
  assert.deepEqual(result.lists.map((l) => [l.key, Boolean(l.data)]), [['models_off', true], ['fabrics_off', true], ['models_dropped', true], ['covers_dropped', true]]);
  assert.deepEqual(result.items, ['EAST COAST Fuel Surcharge for 12/15/26 - 12/21/26 is 50.5%']);
  assert.deepEqual(result.sections.map((s) => s.summary), [
    '12 models can’t be ordered.',
    '4 covers off, 7 covers back on, as of 12/14/26.',
    '7 models dropped for good.',
    '3 cover series and 2 colors dropped for good.',
  ]);
  assert.ok(best.calls.filter((c) => c.url.includes('articleID=')).every((c) => c.cookie === 'JSESSIONID=abc'));
});

test('one list Best changed, took down or can’t serve doesn’t hide the others', async () => {
  const news = NEWS.replace(/<a [^>]*articleID=5">[^<]*<\/a>/, '');
  const best = fakeBest({
    accept: () => true,
    news,
    lists: { 2: '<html><td class="detail_left"><p>See the attached PDF.</p></td></html>', 3: new Response('down', { status: 500 }) },
  });
  const result = await testBestLogin({ username: 'sunny', password: 'pw' }, best.fetchFn);
  const byKey = Object.fromEntries(result.lists.map((l) => [l.key, l]));
  assert.equal(byKey.models_off.problem, 'Couldn’t read it: it has no MODEL column.');
  assert.match(byKey.fabrics_off.problem, /^Couldn’t open it\. .*500/);
  assert.equal(byKey.covers_dropped.missing, 'Best hasn’t posted one since the last Market.');
  assert.ok(byKey.models_dropped.data);
  assert.deepEqual(result.sections.map((s) => s.state), ['problem', 'problem', 'ok', 'missing']);
});

test('lists from two Markets are both read, each under its own name', async () => {
  const news = NEWS.replace('</a>\n  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=5">', '</a>\n  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=6">Dropped Models High Point Spring 2027</a>\n  <a href="news.do?action=details&amp;articleType=DL&amp;articleID=5">');
  const best = fakeBest({ accept: () => true, news, lists: { 6: DROPPED_MODELS } });
  const result = await testBestLogin({ username: 'sunny', password: 'pw' }, best.fetchFn);
  assert.deepEqual(result.sections.map((s) => s.title), [
    'Models turned off for now',
    'Fabrics and bundles turned off for now',
    'Models dropped at High Point Fall 2026',
    'Models dropped at High Point Spring 2027',
    'Covers dropped at High Point Fall 2026',
  ]);
});

test('a sign-in lost partway through says so instead of reading the login page as a list', async () => {
  const best = fakeBest({ accept: () => true, lists: { 4: '<form><input name="userid_login"></form>' } });
  await assert.rejects(testBestLogin({ username: 'sunny', password: 'pw' }, best.fetchFn), /signed the admin out partway through/);
});
