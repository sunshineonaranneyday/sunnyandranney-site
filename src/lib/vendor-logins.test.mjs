import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from './admin/d1-for-tests.mjs';
import {
  listLogins,
  loginKeyConfigured,
  loginFor,
  loginsForChecker,
  openPassword,
  removeLogin,
  saveLogin,
  sealPassword,
} from './vendor-logins.mjs';

const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const best = { vendor_id: 'ven_best', vendor_name: 'Best Home Furnishings', username: 'sunny', password: 'hunter2' };

test('a sealed password opens only for its own vendor and key', async () => {
  const sealed = await sealPassword('hunter2', 'ven_best', key);
  assert.ok(!sealed.includes('hunter2'));
  assert.equal(await openPassword(sealed, 'ven_best', key), 'hunter2');
  await assert.rejects(openPassword(sealed, 'ven_other', key));
  const otherKey = btoa(String.fromCharCode(...new Uint8Array(32)));
  await assert.rejects(openPassword(sealed, 'ven_best', otherKey));
});

test('the key must be 32 bytes', () => {
  assert.equal(loginKeyConfigured({ VENDOR_LOGIN_KEY: key }), true);
  assert.equal(loginKeyConfigured({ VENDOR_LOGIN_KEY: 'short' }), false);
  assert.equal(loginKeyConfigured({}), false);
});

test('the admin list never carries the password', async () => {
  const { db, sqlite } = database();
  assert.equal(await saveLogin(db, key, best, 'manager@example.com'), null);
  const [row] = await listLogins(db);
  assert.deepEqual(Object.keys(row).sort(), ['has_password', 'updated_at', 'updated_by', 'username', 'vendor_id', 'vendor_name']);
  assert.equal(row.has_password, true);
  assert.equal(row.updated_by, 'manager@example.com');
  const stored = sqlite.prepare('SELECT password_sealed FROM vendor_logins').get().password_sealed;
  assert.ok(!stored.includes('hunter2'));
});

test('a blank password keeps the saved one; a new one replaces it', async () => {
  const { db } = database();
  await saveLogin(db, key, best, 'a@example.com');
  assert.equal(await saveLogin(db, key, { ...best, username: 'sunny2', password: '' }, 'b@example.com'), null);
  let [login] = await loginsForChecker(db, key);
  assert.deepEqual([login.username, login.password], ['sunny2', 'hunter2']);
  await saveLogin(db, key, { ...best, password: 'newpass' }, 'b@example.com');
  [login] = await loginsForChecker(db, key);
  assert.equal(login.password, 'newpass');
});

test('a login needs a vendor and a username', async () => {
  const { db } = database();
  assert.match(await saveLogin(db, key, { ...best, vendor_id: '' }, 'a'), /Which vendor/);
  assert.match(await saveLogin(db, key, { ...best, username: ' ' }, 'a'), /username/);
  assert.deepEqual(await listLogins(db), []);
});

test('a username saved before its password waits for one, and the checker skips it', async () => {
  const { db } = database();
  assert.equal(await saveLogin(db, key, { ...best, password: '' }, 'a'), null);
  const [row] = await listLogins(db);
  assert.deepEqual([row.username, row.has_password], ['sunny', false]);
  assert.deepEqual(await loginsForChecker(db, key), []);
  await saveLogin(db, key, { ...best, password: 'later' }, 'b');
  const [login] = await loginsForChecker(db, key);
  assert.equal(login.password, 'later');
  assert.equal((await listLogins(db))[0].has_password, true);
});

test('removing a login forgets it', async () => {
  const { db } = database();
  await saveLogin(db, key, best, 'a');
  await removeLogin(db, 'ven_best');
  assert.deepEqual(await listLogins(db), []);
});

test('the 0016 rebuild keeps a saved login, and the table then takes a username alone', async () => {
  const { db, sqlite, migrate } = database({ before: '0016' });
  // Written the way 0015's code wrote it, before a password could be missing.
  const sealed = await sealPassword('hunter2', 'ven_best', key);
  sqlite
    .prepare('INSERT INTO vendor_logins (vendor_id, vendor_name, username, password_sealed, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run('ven_best', 'Best Home Furnishings', 'sunny', sealed, '2026-12-16T00:00:00.000Z', 'a@example.com');
  migrate();
  const [login] = await loginsForChecker(db, key);
  assert.deepEqual([login.vendor_id, login.username, login.password], ['ven_best', 'sunny', 'hunter2']);
  assert.equal(await saveLogin(db, key, { vendor_id: 'ven_jofran', vendor_name: 'Jofran', username: 'amptab' }, 'a'), null);
  assert.deepEqual((await listLogins(db)).map((l) => [l.vendor_id, l.has_password]), [['ven_best', true], ['ven_jofran', false]]);
});

test('loginFor opens one vendor’s login, and gives nothing until it has a password', async () => {
  const { db } = database();
  await saveLogin(db, key, { ...best, password: '' }, 'a');
  assert.equal(await loginFor(db, key, 'ven_best'), null);
  await saveLogin(db, key, best, 'a');
  assert.deepEqual(await loginFor(db, key, 'ven_best'), { username: 'sunny', password: 'hunter2' });
  assert.equal(await loginFor(db, key, 'ven_other'), null);
});
