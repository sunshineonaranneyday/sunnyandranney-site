export const prerender = false;

import type { APIRoute } from 'astro';
import { medusaStoreFetch, type MedusaStoreEnv } from '@/lib/medusa-store';

const CART_COOKIE = 'sr_cart_id';
const COUNT_COOKIE = 'sr_cart_n';
const SESSION_COOKIE = 'sr_customer_session';

function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function reply(status: number, data: unknown, cookies: string[] = []) {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

export const POST: APIRoute = async ({ request, locals }) => {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (origin && host && new URL(origin).host !== host) {
    return reply(403, { error: 'Cross-origin requests are not allowed.' });
  }

  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  const cookies = parseCookies(request.headers.get('cookie'));
  const cartId = cookies[CART_COOKIE] ?? '';
  const token = cookies[SESSION_COOKIE] ?? null;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return reply(400, { error: 'Invalid JSON body.' });
  }

  const action = typeof body.action === 'string' ? body.action : '';
  if (!cartId || !cartId.startsWith('wcart_')) {
    if (action === 'get') return reply(200, { cart: null });
    return reply(400, { error: 'Your cart is empty.' });
  }

  try {
    if (action === 'get') {
      const res = await medusaStoreFetch(env, 'checkout/cart', {
        method: 'POST',
        token,
        body: { op: 'fetch', cart_id: cartId },
      });
      return reply(res.status, await res.json().catch(() => ({ cart: null })));
    }

    if (action === 'details') {
      const res = await medusaStoreFetch(env, 'checkout/cart', {
        method: 'POST',
        token,
        body: {
          op: 'set_details',
          cart_id: cartId,
          email: body.email,
          customer_name: body.customer_name,
          phone: body.phone,
          fulfillment_method: body.fulfillment_method,
          pickup_location: body.pickup_location,
          shipping_address: body.shipping_address,
          use_store_credit: body.use_store_credit,
        },
      });
      return reply(res.status, await res.json().catch(() => ({ error: 'Could not update details.' })));
    }

    if (action === 'gift_card') {
      const res = await medusaStoreFetch(env, 'checkout/gift-card', {
        method: 'POST',
        token,
        body: { cart_id: cartId, code: body.code },
      });
      const json = (await res.json().catch(() => null)) as { cart?: unknown; message?: string } | null;
      return reply(res.status, res.ok ? json : { error: json?.message ?? 'Gift card could not be applied.' });
    }

    if (action === 'remove_gift_card') {
      const res = await medusaStoreFetch(env, 'checkout/cart', {
        method: 'POST',
        token,
        body: { op: 'remove_gift_card', cart_id: cartId },
      });
      return reply(res.status, await res.json().catch(() => ({ error: 'Could not remove gift card.' })));
    }

    if (action === 'intent') {
      const res = await medusaStoreFetch(env, 'checkout/intent', {
        method: 'POST',
        token,
        body: { cart_id: cartId },
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      return reply(res.status, res.ok ? json : { error: (json?.message as string) ?? 'Payment setup failed.' });
    }

    if (action === 'complete') {
      const res = await medusaStoreFetch(env, 'checkout/complete', {
        method: 'POST',
        token,
        body: { cart_id: cartId },
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        return reply(res.status, { error: (json?.message as string) ?? 'Could not complete order.' });
      }
      return reply(200, json, [
        `${CART_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
        `${COUNT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`,
      ]);
    }

    return reply(400, { error: 'Unknown checkout action.' });
  } catch {
    return reply(502, { error: 'Could not reach the store server. Try again.' });
  }
};
