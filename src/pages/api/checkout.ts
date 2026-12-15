export const prerender = false;

import type { APIRoute } from 'astro';
import { isMedusaCatalogEnabled, medusaStoreFetch, type MedusaStoreEnv } from '../../lib/medusa-store.ts';
import {
  BUY_NOW_CART_COOKIE,
  CART_ID_COOKIE,
  CUSTOMER_SESSION_COOKIE,
  clearBuyNowCartCookie,
  clearCartCookies,
  isSameOrigin,
  jsonReply,
  parseCookies,
} from '../../lib/store-cookies.ts';

export const POST: APIRoute = async ({ request, locals }) => {
  if (!isSameOrigin(request)) {
    return jsonReply(403, { error: 'Cross-origin requests are not allowed.' });
  }

  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  if (!isMedusaCatalogEnabled(env)) {
    return jsonReply(503, { error: 'Direct checkout is not enabled on this storefront yet.' });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonReply(400, { error: 'Invalid JSON body.' });
  }

  const cookies = parseCookies(request.headers.get('cookie'));
  const isBuyNow = body.buy_now === true;
  const cartId = (isBuyNow ? cookies[BUY_NOW_CART_COOKIE] : cookies[CART_ID_COOKIE]) ?? '';
  const token = cookies[CUSTOMER_SESSION_COOKIE] ?? null;

  const action = typeof body.action === 'string' ? body.action : '';
  if (!cartId || !cartId.startsWith('wcart_')) {
    if (action === 'get') return jsonReply(200, { cart: null });
    return jsonReply(400, { error: 'Your bag is empty.' });
  }

  try {
    if (action === 'get') {
      const res = await medusaStoreFetch(env, 'checkout/cart', {
        method: 'POST',
        token,
        body: { op: 'fetch', cart_id: cartId },
      });
      return jsonReply(res.status, await res.json().catch(() => ({ cart: null })));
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
          fulfillment_method: 'pickup',
          pickup_location: body.pickup_location === 'warehouse' ? 'warehouse' : 'store',
          use_store_credit: body.use_store_credit,
        },
      });
      return jsonReply(res.status, await res.json().catch(() => ({ error: 'Could not update details.' })));
    }

    if (action === 'gift_card') {
      const res = await medusaStoreFetch(env, 'checkout/gift-card', {
        method: 'POST',
        token,
        body: { cart_id: cartId, code: body.code },
      });
      const json = (await res.json().catch(() => null)) as { cart?: unknown; message?: string } | null;
      return jsonReply(res.status, res.ok ? json : { error: json?.message ?? 'Gift card could not be applied.' });
    }

    if (action === 'remove_gift_card') {
      const res = await medusaStoreFetch(env, 'checkout/cart', {
        method: 'POST',
        token,
        body: { op: 'remove_gift_card', cart_id: cartId },
      });
      return jsonReply(res.status, await res.json().catch(() => ({ error: 'Could not remove gift card.' })));
    }

    if (action === 'intent') {
      const res = await medusaStoreFetch(env, 'checkout/intent', {
        method: 'POST',
        token,
        body: { cart_id: cartId },
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      return jsonReply(res.status, res.ok ? json : { error: (json?.message as string) ?? 'Payment setup failed.' });
    }

    if (action === 'complete') {
      const res = await medusaStoreFetch(env, 'checkout/complete', {
        method: 'POST',
        token,
        body: { cart_id: cartId },
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        return jsonReply(res.status, { error: (json?.message as string) ?? 'Could not complete order.' });
      }
      return jsonReply(
        200,
        json,
        isBuyNow ? [clearBuyNowCartCookie()] : clearCartCookies(),
      );
    }

    return jsonReply(400, { error: 'Unknown checkout action.' });
  } catch {
    return jsonReply(502, { error: 'Could not reach the store server. Try again.' });
  }
};
