import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from './admin/d1-for-tests.mjs';
import { saveLogin } from './vendor-logins.mjs';
import { answerLoginRequest } from './vendor-login-for-medusa.mjs';

const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const readKey = 'r'.repeat(44);
const env = { VENDOR_LOGIN_KEY: key, VENDOR_LOGIN_READ_KEY: readKey };
const coaster = { vendor_id: 'ven_coaster', vendor_name: 'Coaster Furniture', username: 'store-login', password: 'hunter2' };

test('Medusa, with the read key, gets the login saved on Admin > Vendors', async () => {
  const { db } = database();
  await saveLogin(db, key, coaster, 'manager@example.com');
  const answer = await answerLoginRequest({ authorization: `Bearer ${readKey}`, body: { vendor_id: 'ven_coaster' }, env, db });
  assert.deepEqual(answer, { status: 200, body: { username: 'store-login', password: 'hunter2' } });
});

test('a missing or wrong key gets nothing, not even whether the vendor has a login', async () => {
  const { db } = database();
  await saveLogin(db, key, coaster, 'manager@example.com');
  for (const authorization of [null, '', 'Bearer ', `Bearer ${readKey}x`, `Basic ${readKey}`, readKey]) {
    const answer = await answerLoginRequest({ authorization, body: { vendor_id: 'ven_coaster' }, env, db });
    assert.equal(answer.status, 401);
    assert.ok(!JSON.stringify(answer.body).includes('hunter2'));
  }
});

test('a vendor with no password saved is a 404, and no vendor a 400', async () => {
  const { db } = database();
  await saveLogin(db, key, { ...coaster, password: '' }, 'manager@example.com');
  assert.deepEqual(await answerLoginRequest({ authorization: `Bearer ${readKey}`, body: { vendor_id: 'ven_coaster' }, env, db }), {
    status: 404,
    body: { saved: false, error: 'No password is saved for this vendor on Admin > Vendors.' },
  });
  assert.equal((await answerLoginRequest({ authorization: `Bearer ${readKey}`, body: { vendor_id: 'ven_other' }, env, db })).status, 404);
  assert.equal((await answerLoginRequest({ authorization: `Bearer ${readKey}`, body: null, env, db })).status, 400);
});

test('nothing is answered until both keys are set, and a short read key counts as unset', async () => {
  const { db } = database();
  for (const partial of [{ VENDOR_LOGIN_KEY: key }, { VENDOR_LOGIN_READ_KEY: readKey }, { VENDOR_LOGIN_KEY: key, VENDOR_LOGIN_READ_KEY: 'short' }]) {
    assert.equal((await answerLoginRequest({ authorization: `Bearer ${readKey}`, body: { vendor_id: 'ven_coaster' }, env: partial, db })).status, 503);
  }
});

test('a password sealed for another key is a 409, never a guess', async () => {
  const { db } = database();
  const otherKey = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  await saveLogin(db, otherKey, coaster, 'manager@example.com');
  assert.equal((await answerLoginRequest({ authorization: `Bearer ${readKey}`, body: { vendor_id: 'ven_coaster' }, env, db })).status, 409);
});

test('a database that fails throws, for a 500, never the 409 that says to retype the password', async () => {
  const broken = { prepare() { throw new Error('D1_ERROR: database is unavailable'); } };
  await assert.rejects(
    answerLoginRequest({ authorization: `Bearer ${readKey}`, body: { vendor_id: 'ven_coaster' }, env, db: broken }),
    /database is unavailable/,
  );
});
