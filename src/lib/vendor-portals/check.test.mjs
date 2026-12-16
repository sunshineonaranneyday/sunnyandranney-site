import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPortal } from './check.mjs';
import { vendorsToCheck } from './index.mjs';
import { PortalError } from './session.mjs';

const best = { id: 'ven_best', code: 'BHF', name: 'Best Home Furnishings' };
const read = { message: 'Signed in to Best’s dealer portal.', items: ['Fuel surcharge'], sections: [], lists: ['the lists'] };

/** A check with every part standing in, and a log of what it recorded and sent. */
function parts(over = {}) {
  const seen = { recorded: [], sent: [], logged: [] };
  return {
    seen,
    parts: {
      portal: {
        test: async () => read,
        registerLists: () => ({ off: [{ codes: ['2968DW'], back: 'Mid December' }] }),
        describeRegister: (o) => `matched ${o.off.matched}`,
        ...over.portal,
      },
      login: over.login ?? (async () => ({ username: 'u', password: 'p' })),
      sendLists: over.sendLists ?? (async (lists) => (seen.sent.push(lists), { off: { listed: 1, matched: 1 }, dropped: null })),
      record: async (o) => void seen.recorded.push(o),
      log: (...args) => void seen.logged.push(args),
    },
  };
}

test('reads the portal, sends the register its lists, and records how it went', async () => {
  const { seen, parts: p } = parts();
  const result = await checkPortal(best, p);
  assert.deepEqual(result, { ok: true, message: read.message, items: read.items, sections: [], register: { ok: true, line: 'matched 1' } });
  assert.deepEqual(seen.sent, [{ off: [{ codes: ['2968DW'], back: 'Mid December' }] }]);
  assert.deepEqual(seen.recorded, [{ ok: true, note: 'matched 1' }]);
});

test('a register Medusa wouldn’t update is a failed check, though the login worked', async () => {
  const { seen, parts: p } = parts({ sendLists: async () => { throw new Error('No vendor has the code BHF'); } });
  const result = await checkPortal(best, p);
  assert.equal(result.ok, true);
  assert.deepEqual(result.register, { ok: false, line: 'The register wasn’t updated: No vendor has the code BHF' });
  assert.deepEqual(seen.recorded, [{ ok: false, note: result.register.line }]);
  assert.equal(seen.logged.length, 1);
});

test('when none of the register’s lists could be read, nothing is sent and the check fails', async () => {
  const { seen, parts: p } = parts({ portal: { registerLists: () => ({}) } });
  const result = await checkPortal(best, p);
  assert.equal(result.register.ok, false);
  assert.deepEqual(seen.sent, []);
  assert.equal(seen.recorded[0].ok, false);
});

test('a portal that says no, or can’t be reached, comes back in plain words and is recorded', async () => {
  let { seen, parts: p } = parts({ portal: { test: async () => { throw new PortalError('Best didn’t accept that username and password.'); } } });
  assert.deepEqual(await checkPortal(best, p), { ok: false, error: 'Best didn’t accept that username and password.', status: 200 });
  assert.deepEqual(seen.recorded, [{ ok: false, note: 'Best didn’t accept that username and password.' }]);

  ({ seen, parts: p } = parts({ portal: { test: async () => { throw new TypeError('fetch failed'); } } }));
  const down = await checkPortal(best, p);
  assert.deepEqual(down, { ok: false, error: 'Best Home Furnishings’s portal couldn’t be reached. Try again in a minute.', status: 502 });
  assert.equal(seen.logged.length, 1);
  assert.ok(!JSON.stringify(seen.logged).includes('"p"'), 'never logs the password');
});

test('no portal, no password, or a password that won’t open stops before signing in', async () => {
  let signedIn = false;
  const signIn = { test: async () => ((signedIn = true), read) };
  assert.equal((await checkPortal(best, { ...parts().parts, portal: null })).status, 400);
  assert.deepEqual(await checkPortal(best, parts({ portal: signIn, login: async () => null }).parts), { ok: false, error: 'Save the password first.', status: 400 });
  const { seen, parts: p } = parts({ portal: signIn, login: async () => { throw new Error('bad tag'); } });
  assert.deepEqual(await checkPortal(best, p), { ok: false, error: 'The saved password can’t be opened. Type it again and Save.', status: 409 });
  assert.equal(seen.recorded[0].ok, false);
  assert.equal(signedIn, false);
});

test('the nightly run checks only active vendors with a portal the admin reads and a password', () => {
  const vendors = [
    { id: 'ven_best', code: 'BHF', active: true },
    { id: 'ven_off', code: 'BHF', active: false },
    { id: 'ven_jofran', code: 'JOF', active: true },
    { id: 'ven_nocode', code: null, active: true },
    { id: 'ven_nopass', code: 'BHF', active: true },
  ];
  const logins = ['ven_best', 'ven_off', 'ven_jofran', 'ven_nocode'].map((vendor_id) => ({ vendor_id, has_password: true })).concat({ vendor_id: 'ven_nopass', has_password: false });
  assert.deepEqual(vendorsToCheck(vendors, logins).map((v) => v.id), ['ven_best']);
});
