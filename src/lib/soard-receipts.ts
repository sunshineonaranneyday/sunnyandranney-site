/**
 * The store's buys go on SOARD's Mercury cards. The "Bought at a store" page
 * lists the SOARD card charges still missing a receipt, the person picks
 * theirs, and the receipt photo goes onto it in Mercury through SOARD's site
 * (its Mercury connection is on the IP allow-list; the store's isn't).
 * Nothing is matched by itself: the person picks the charge.
 */

export const SOARD_RECEIPTS_URL = 'https://sunshineonaranneyday.com/api/store-receipts';

export type SoardReceiptsEnv = { STORE_RECEIPTS_KEY?: string };

export type CardCharge = { id: string; vendor: string; cents: number; at: string; cardholder: string | null };

export class SoardProblem extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function soard(env: SoardReceiptsEnv, init: RequestInit, fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  const key = env.STORE_RECEIPTS_KEY?.trim();
  if (!key) throw new SoardProblem('The admin isn’t connected to SOARD’s Mercury yet. Set STORE_RECEIPTS_KEY.', 503);
  let res: Response;
  try {
    res = await fetchImpl(SOARD_RECEIPTS_URL, {
      ...init,
      headers: { 'X-Store-Key': key, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new SoardProblem('SOARD’s site didn’t answer. Try again in a minute.', 502);
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body?.ok) {
    const said = typeof body?.error === 'string' ? body.error : `SOARD’s site answered ${res.status}`;
    throw new SoardProblem(said, res.status >= 500 || res.status === 401 ? 502 : res.status);
  }
  return body;
}

/** SOARD card charges of the last month with no receipt yet, newest first */
export async function chargesWaiting(env: SoardReceiptsEnv, fetchImpl: typeof fetch = fetch): Promise<CardCharge[]> {
  const body = await soard(env, { method: 'GET' }, fetchImpl);
  return Array.isArray(body.charges) ? (body.charges as CardCharge[]) : [];
}

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * The receipt photo onto the charge picked. `name` stays the same for one
 * receipt (the page's client id), so a retry isn't sent to Mercury twice.
 */
export async function sendReceipt(
  env: SoardReceiptsEnv,
  input: { charge_id: unknown; receipt: unknown; name: unknown },
  by: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ already: boolean }> {
  const chargeId = typeof input.charge_id === 'string' ? input.charge_id.trim() : '';
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const receipt = input.receipt as { type?: unknown; data?: unknown } | null;
  if (!chargeId || chargeId.length > 100) throw new SoardProblem('Pick the card charge', 400);
  if (!/^[\w-]{1,100}$/.test(name)) throw new SoardProblem('The receipt needs a name', 400);
  if (!receipt || typeof receipt.data !== 'string' || !receipt.data || !PHOTO_TYPES.has(String(receipt.type))) {
    throw new SoardProblem('The receipt photo is missing', 400);
  }
  const body = await soard(env, { method: 'POST', body: JSON.stringify({ charge_id: chargeId, receipt: { type: receipt.type, data: receipt.data }, name, by }) }, fetchImpl);
  return { already: body.already === true };
}
