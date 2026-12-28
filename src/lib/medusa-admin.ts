import { STAFF_MEDUSA_PATH } from './staff-pins.mjs';

export {
  checkRegisterStaffPermission,
  isRegisterRole,
  isRegisterStaffId,
  planRegisterStaffSync,
  REGISTER_PIN_RE,
  REGISTER_ROLES,
  ROLE_LABELS,
  STAFF_MEDUSA_PATH,
} from './staff-pins.mjs';

/**
 * The admin's line to the Medusa backend, where purchasing, receiving and the
 * warehouse live. Server-side only: the secret key never reaches a browser.
 * Pages call it while rendering, and the browser reaches it through
 * /api/admin/medusa/*, which adds who is acting.
 */

export interface MedusaEnv {
  MEDUSA_BACKEND_URL?: string;
  MEDUSA_ADMIN_KEY?: string;
}

export type RegisterStaffRole = 'associate' | 'manager' | 'owner';

export interface RegisterStaffMember {
  id: string;
  staff_id: string;
  display_name: string;
  role: RegisterStaffRole;
  active: boolean;
  has_pin: boolean;
  has_approval_code: boolean;
  avatar_url?: string | null;
  has_custom_avatar?: boolean;
  has_website_avatar?: boolean;
}

export interface DirectoryUser {
  id: string;
  email: string;
  name: string;
  domain: string;
  org_unit: string | null;
  title: string | null;
}

export interface DirectoryResult {
  configured: boolean;
  domains: string[];
  users: DirectoryUser[];
  errors: string[];
}

/** Medusa answered with an error, or couldn't be reached. `message` is fit to show. */
export class MedusaProblem extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'MedusaProblem';
    this.status = status;
  }
}

export function medusaConfigured(env: MedusaEnv): boolean {
  return Boolean(env.MEDUSA_BACKEND_URL && env.MEDUSA_ADMIN_KEY);
}

/** Only these parts of Medusa's admin API are reachable from the combined admin. */
export const MEDUSA_PATH = /^(purchasing|warehouse|labels|reports|printers|operations|catalog)(\/[A-Za-z0-9_\-]+)*\/?$/;

/**
 * Settings only the owner may change, reached through their own owner-checked
 * routes and never through the general /api/admin/medusa/* proxy: which Zeffy form
 * the register's gifts go to.
 */
export const OWNER_MEDUSA_PATH = /^giving\/zeffy\/?$/;

/**
 * Where the admin sends what a vendor's dealer portal lists (turned off, dropped), from its
 * own server-side portal check and never through the general proxy.
 */
export const PORTAL_MEDUSA_PATH = /^vendor-catalogs\/[A-Z0-9]{2,8}\/portal-lists\/?$/;

/** Where Admin > Vendors sends a vendor's price list, through its own manager-checked route. */
export const PRICE_LIST_MEDUSA_PATH = /^vendor-catalogs\/[A-Z0-9]{2,8}\/price-list(\/undo)?\/?$/;

/** Where Admin > Customers > Store hours reads and updates store hours (manager-checked) and Google OAuth (owner-checked). */
export const STORE_HOURS_MEDUSA_PATH = /^store-hours(\/(sync-google|apple-synced|google\/(start|location|disconnect)))?\/?$/;

/**
 * How long Medusa gets. A store buy hosts its photos and, until the flip, makes the product in
 * Shopify before it's received, so it gets longer. Emailing an order waits up to 15 seconds for the mail service, so
 * asking for less than that plus Medusa's own work would give up on emails that went. The
 * tie-out's Check now (a POST; the page's own GET of the same path is a quick read) runs live
 * ShopifyQL queries and updates the week's rows and cases, so it gets 45 seconds.
 */
export const patience = (path: string, method: 'GET' | 'POST' = 'GET') =>
  /^(purchasing\/store-buys|purchasing\/shopify-import-product|warehouse\/sold-furniture\/config)\/?$/.test(path)
    ? 60_000
    : /^(catalog\/products(\/[^/]+)?|purchasing\/invoices\/import|vendor-catalogs\/[A-Z0-9]{2,8}\/price-list)\/?$/.test(path) || (method === 'POST' && /^reports\/tie-out\/?$/.test(path))
      ? 45_000
      : /^purchasing\/orders\/[^/]+\/email\/?$/.test(path) || STORE_HOURS_MEDUSA_PATH.test(path)
        ? 30_000
        : 15_000;

export async function medusaFetch(
  env: MedusaEnv,
  path: string,
  init: { method?: 'GET' | 'POST'; body?: unknown; search?: string; signal?: AbortSignal; actor?: string } = {},
): Promise<Response> {
  if (!medusaConfigured(env)) {
    throw new MedusaProblem('The admin isn’t connected to Medusa yet. Set MEDUSA_BACKEND_URL and MEDUSA_ADMIN_KEY.', 503);
  }
  if (
    !MEDUSA_PATH.test(path) &&
    !OWNER_MEDUSA_PATH.test(path) &&
    !PORTAL_MEDUSA_PATH.test(path) &&
    !PRICE_LIST_MEDUSA_PATH.test(path) &&
    !STAFF_MEDUSA_PATH.test(path) &&
    !STORE_HOURS_MEDUSA_PATH.test(path)
  ) {
    throw new MedusaProblem(`Not an admin path the admin may use: ${path}`, 400);
  }
  const base = env.MEDUSA_BACKEND_URL!.replace(/\/+$/, '');
  // The site wants a trailing slash on every address; Medusa's routes have none.
  const url = `${base}/admin/${path.replace(/\/+$/, '')}${init.search ?? ''}`;
  try {
    return await fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Basic ${btoa(`${env.MEDUSA_ADMIN_KEY}:`)}`,
        ...(init.actor ? { 'X-Admin-Actor': init.actor } : {}),
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal ?? AbortSignal.timeout(patience(path, init.method ?? 'GET')),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new MedusaProblem(timedOut ? 'Medusa took too long to answer.' : 'Medusa can’t be reached right now.', 502);
  }
}

export async function medusaJson<T>(env: MedusaEnv, path: string, init: Parameters<typeof medusaFetch>[2] = {}): Promise<T> {
  const res = await medusaFetch(env, path, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const message = (body as { message?: string } | null)?.message ?? `Medusa answered ${res.status}`;
    throw new MedusaProblem(message, res.status);
  }
  return body as T;
}

export async function listRegisterStaff(
  env: MedusaEnv,
  init: { signal?: AbortSignal } = {},
): Promise<RegisterStaffMember[]> {
  const res = await medusaJson<{ staff: RegisterStaffMember[] }>(env, 'register-staff', { signal: init.signal });
  return (res.staff ?? []).filter((person) => person.active);
}

export async function listDirectoryUsers(env: MedusaEnv, actor: string): Promise<DirectoryResult> {
  return medusaJson<DirectoryResult>(env, 'register-staff/directory', { actor });
}
