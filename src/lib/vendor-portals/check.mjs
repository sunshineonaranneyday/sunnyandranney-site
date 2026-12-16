import { PortalError } from './session.mjs';

/**
 * Signs in to one vendor's dealer portal, reads it, and sends the register what the portal
 * lists (turned off, dropped). Test login and the nightly run both go through here. The parts
 * that reach outside (the saved login, Medusa) are passed in, so a test can stand them in.
 * The login never leaves the server. Every outcome is recorded for Admin > Vendors.
 *
 * Returns { ok: true, message, items, sections, register: { ok, line } } when the portal was
 * read, else { ok: false, error, status }. A portal read whose register update failed is
 * ok: true with register.ok false: the login works, but the register is out of date.
 *
 * @param {{ code: string, name: string, id: string }} vendor
 * @param {{
 *   portal: { test: Function, registerLists: Function, describeRegister: Function } | null,
 *   login: () => Promise<{ username: string, password: string } | null>,
 *   sendLists: (lists: object) => Promise<{ off: object | null, dropped: object | null }>,
 *   record: (outcome: { ok: boolean, note: string }) => Promise<void>,
 *   log?: (message: string, err: unknown) => void,
 * }} parts
 * @returns {Promise<
 *   | { ok: true, message: string, items: string[], sections: object[], register: { ok: boolean, line: string } }
 *   | { ok: false, error: string, status: number }
 * >}
 */
export async function checkPortal(vendor, { portal, login, sendLists, record, log = console.error }) {
  if (!portal) return { ok: false, error: `The admin can’t sign in to ${vendor.name}’s portal yet.`, status: 400 };

  let saved;
  try {
    saved = await login();
  } catch {
    const error = 'The saved password can’t be opened. Type it again and Save.';
    await record({ ok: false, note: error });
    return { ok: false, error, status: 409 };
  }
  if (!saved) return { ok: false, error: 'Save the password first.', status: 400 };

  let read;
  try {
    read = await portal.test(saved);
  } catch (err) {
    if (err instanceof PortalError) {
      await record({ ok: false, note: err.message });
      return { ok: false, error: err.message, status: 200 };
    }
    // A bug or a dead network: log it (never the login) and keep the message plain.
    log(`vendor portal check for ${vendor.code} failed`, err instanceof Error ? err.stack : err);
    const error = `${vendor.name}’s portal couldn’t be reached. Try again in a minute.`;
    await record({ ok: false, note: error });
    return { ok: false, error, status: 502 };
  }

  const lists = portal.registerLists(read.lists);
  let register;
  if (!Object.keys(lists).length) {
    register = { ok: false, line: 'The register wasn’t updated: none of the lists it uses could be read.' };
  } else {
    try {
      register = { ok: true, line: portal.describeRegister(await sendLists(lists)) };
    } catch (err) {
      // Medusa said no or couldn't be reached: its message is already plain.
      log(`vendor portal lists for ${vendor.code} weren't saved`, err instanceof Error ? err.stack : err);
      register = { ok: false, line: `The register wasn’t updated: ${err instanceof Error ? err.message : 'Medusa didn’t answer.'}` };
    }
  }
  await record({ ok: register.ok, note: register.line });
  return { ok: true, message: read.message, items: read.items, sections: read.sections, register };
}
