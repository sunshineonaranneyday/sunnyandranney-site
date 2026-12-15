import assert from 'node:assert/strict';
import test from 'node:test';
import { SOARD_RECEIPTS_URL, SoardProblem, chargesWaiting, sendReceipt } from './soard-receipts.ts';

const env = { STORE_RECEIPTS_KEY: 'store-key' };
const receipt = { type: 'image/jpeg', data: 'cmVjZWlwdA==' };

function soard(answer) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, key: init.headers['X-Store-Key'], body: init.body ? JSON.parse(init.body) : null });
    const [status, body] = typeof answer === 'function' ? answer() : answer;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
}

test('reads the charges waiting on a receipt from SOARD with the store key', async () => {
  const charge = { id: 'tx1', vendor: 'ROSS STORES', cents: 9592, at: '2026-12-14T15:00:00Z', cardholder: 'Staci' };
  const { calls, fetchImpl } = soard([200, { ok: true, charges: [charge] }]);
  assert.deepEqual(await chargesWaiting(env, fetchImpl), [charge]);
  assert.deepEqual(calls, [{ url: SOARD_RECEIPTS_URL, method: 'GET', key: 'store-key', body: null }]);
});

test('sends the receipt for the charge picked, with who sent it', async () => {
  const { calls, fetchImpl } = soard([201, { ok: true, charge_id: 'tx1', already: false }]);
  assert.deepEqual(await sendReceipt(env, { charge_id: 'tx1', receipt, name: 'store-buy-abc' }, 'staci@example.com', fetchImpl), { already: false });
  assert.deepEqual(calls[0].body, { charge_id: 'tx1', receipt, name: 'store-buy-abc', by: 'staci@example.com' });
});

test('says what went wrong, and never calls SOARD with nothing to send', async () => {
  const { calls, fetchImpl } = soard([502, { ok: false, error: 'Mercury refused the receipt (IP not allowed)' }]);
  await assert.rejects(sendReceipt(env, { charge_id: 'tx1', receipt, name: 'n' }, 'me', fetchImpl), (e) => e instanceof SoardProblem && e.status === 502 && /IP not allowed/.test(e.message));
  for (const bad of [
    { charge_id: '', receipt, name: 'n' },
    { charge_id: 'tx1', receipt: null, name: 'n' },
    { charge_id: 'tx1', receipt: { type: 'text/html', data: 'x' }, name: 'n' },
    { charge_id: 'tx1', receipt, name: '../x' },
  ]) {
    await assert.rejects(sendReceipt(env, bad, 'me', fetchImpl), (e) => e instanceof SoardProblem && e.status === 400);
  }
  assert.equal(calls.length, 1);
  await assert.rejects(chargesWaiting({}, fetchImpl), (e) => e instanceof SoardProblem && e.status === 503);
  // A wrong key on our side is our problem, not the person's request
  const wrongKey = soard([401, { ok: false, error: 'bad key' }]);
  await assert.rejects(chargesWaiting(env, wrongKey.fetchImpl), (e) => e.status === 502 && e.message === 'bad key');
  const down = soard(() => { throw new Error('offline'); });
  await assert.rejects(chargesWaiting(env, down.fetchImpl), (e) => e.status === 502);
});
