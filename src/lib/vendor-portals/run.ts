import type { Vendor } from '@/lib/buying';
import { medusaJson, type MedusaEnv } from '@/lib/medusa-admin';
import { loginFor, recordCheck } from '@/lib/vendor-logins.mjs';
import { checkPortal } from './check.mjs';
import { portalFor } from './index.mjs';

/** checkPortal with the real parts: the sealed login in D1 and Medusa's portal-lists route. */
export function runPortalCheck(env: MedusaEnv & { VENDOR_LOGIN_KEY?: string }, db: D1Database, vendor: Vendor, now = new Date()) {
  return checkPortal(
    { id: vendor.id, code: vendor.code ?? '', name: vendor.name },
    {
      portal: portalFor(vendor.code),
      login: () => loginFor(db, env.VENDOR_LOGIN_KEY, vendor.id),
      sendLists: (lists: object) =>
        medusaJson(env, `vendor-catalogs/${vendor.code}/portal-lists`, { method: 'POST', body: { as_of: now.toISOString(), ...lists } }),
      record: (outcome: { ok: boolean; note: string }) => recordCheck(db, vendor.id, outcome, now),
    },
  );
}
