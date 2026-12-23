import { medusaJson, type MedusaEnv } from '@/lib/medusa-admin';
import { loginFor } from '@/lib/vendor-logins.mjs';
import { buildPortalOrder, dropPortalOrder, markAddedByHand, sendPortalOrder } from './orders.mjs';

type Login = { username: string; password: string };
type Answer<T> =
  | { ok: true; result: T }
  | { ok: false; error: string; portal: boolean; unsure?: boolean; quote?: string | null; added?: unknown[]; removed?: string[]; rejected?: unknown[] };

/** What the vendor-orders Worker answers over its service binding (workers/vendor-orders). */
export interface VendorOrdersWorker {
  bestQuote(login: Login, order: unknown): Promise<Answer<{ quote: string; added: unknown[]; removed: string[]; rejected: unknown[] }>>;
  bestRelease(login: Login, quote: string): Promise<Answer<{ quote: string; released_to: string }>>;
  bestDelete(login: Login, quote: string): Promise<Answer<{ quote: string; deleted: true }>>;
}

type OrderEnv = MedusaEnv & { VENDOR_LOGIN_KEY?: string; VENDOR_ORDERS?: VendorOrdersWorker };

export class NoBrowser extends Error {}

/** The real parts: Medusa's PO, the login sealed in D1, and the browser worker. */
function partsFor(env: OrderEnv, db: D1Database) {
  const cart = env.VENDOR_ORDERS;
  if (!cart) throw new NoBrowser('The admin can’t reach its browser for dealer portals yet (the VENDOR_ORDERS binding isn’t set).');
  return {
    readOrder: (id: string) => medusaJson(env, `purchasing/orders/${encodeURIComponent(id)}/portal-order`),
    login: (vendorId: string) => loginFor(db, env.VENDOR_LOGIN_KEY, vendorId),
    cart,
    /**
     * Marks the PO ordered. With a confirmation (the quote it went on), only `onlyLines` are
     * ordered: Medusa puts any other line (a sale that landed during the send) on a new draft.
     */
    markOrdered: async (id: string, confirmation: string | null, by: string, onlyLines?: string[]) => {
      const path = `purchasing/orders/${encodeURIComponent(id)}`;
      const sent = await medusaJson<{ moved?: string[] }>(env, `${path}/send`, {
        method: 'POST',
        body: onlyLines ? { staff_id: by, only_lines: onlyLines } : { staff_id: by },
      });
      if (confirmation) {
        await medusaJson(env, path, {
          method: 'POST',
          body: { staff_id: by, vendor_confirmation: confirmation, confirmed_on: new Date().toISOString().slice(0, 10) },
        });
      }
      return { moved: sent?.moved ?? [] };
    },
    cancelOrder: async (id: string, by: string) => {
      await medusaJson(env, `purchasing/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: { staff_id: by } });
    },
  };
}

export const buildOrder = (env: OrderEnv, db: D1Database, poId: string) => buildPortalOrder(db, poId, partsFor(env, db));
export const sendOrder = (env: OrderEnv, db: D1Database, poId: string, by: string) => sendPortalOrder(db, poId, by, partsFor(env, db));
export const dropOrder = (env: OrderEnv, db: D1Database, poId: string, by: string, then: 'cancel' | 'ordered') => dropPortalOrder(db, poId, by, then, partsFor(env, db));
export const markByHand = (env: OrderEnv, db: D1Database, poId: string, lineId: string) => markAddedByHand(db, poId, lineId, partsFor(env, db));
