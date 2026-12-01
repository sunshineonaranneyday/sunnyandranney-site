import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOARD_STATS_URL, parseSoardStats, readSoardStats, plus } from './soard-stats.mjs';

const good = { roomMakeovers: 303, childrenServed: 213, yearsOfImpact: 14, builtAt: '2026-12-01T15:31:43.513Z' };
const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });
const quiet = async (fn) => { const warn = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = warn; } };

test('SOARD\'s numbers come from SOARD\'s own site, not the old address behind Access', () => {
  assert.equal(SOARD_STATS_URL, 'https://sunshineonaranneyday.com/stats.json');
});

test('only whole numbers above 0 for every one count as SOARD\'s numbers', () => {
  assert.deepEqual(parseSoardStats(good), { roomMakeovers: 303, childrenServed: 213, yearsOfImpact: 14 });
  assert.equal(parseSoardStats({ success: false, error: 'Unauthorized — missing access token' }), null, 'what the old address answered');
  assert.equal(parseSoardStats({ ...good, childrenServed: undefined }), null);
  assert.equal(parseSoardStats({ ...good, roomMakeovers: '303' }), null);
  assert.equal(parseSoardStats({ ...good, yearsOfImpact: 0 }), null);
  assert.equal(parseSoardStats(null), null);
});

test('reading: SOARD\'s numbers, or null when they can\'t be read (never a made-up number)', async () => {
  assert.deepEqual(await readSoardStats(answer(200, good), { tries: 1 }), { roomMakeovers: 303, childrenServed: 213, yearsOfImpact: 14 });
  assert.equal(await quiet(() => readSoardStats(answer(401, { success: false }), { tries: 2, wait: 1 })), null);
  assert.equal(await quiet(() => readSoardStats(answer(200, { roomMakeovers: 'lots' }), { tries: 1 })), null);
  assert.equal(await quiet(() => readSoardStats(async () => { throw new Error('offline'); }, { tries: 1 })), null);
  let calls = 0;
  const flaky = async () => (++calls < 2 ? new Response('', { status: 503 }) : new Response(JSON.stringify(good)));
  assert.equal((await quiet(() => readSoardStats(flaky, { tries: 3, wait: 1 })))?.roomMakeovers, 303, 'a second try');
});

test('written as SOARD writes them', () => {
  assert.equal(plus(303), '303+');
  assert.equal(plus(1204), '1,204+');
});

test('the pages keep no numbers of their own', () => {
  for (const page of ['src/pages/about.astro', 'src/pages/index.astro']) {
    const src = readFileSync(page, 'utf8');
    assert.doesNotMatch(src, /soard-site\.pages\.dev|api\/stats\.json/, `${page}: the old address`);
    assert.doesNotMatch(src, /\?\? ?'?(269|203|17,000|14)\+?'?/, `${page}: a typed fallback`);
    assert.match(src, /getSoardStats\(\)/, `${page} reads SOARD's numbers`);
  }
});
