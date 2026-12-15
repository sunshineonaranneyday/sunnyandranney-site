export const prerender = false;

import type { APIRoute } from 'astro';
import { isMedusaCatalogEnabled, medusaStoreFetch, type MedusaStoreEnv } from '../../lib/medusa-store.ts';
import {
  CUSTOMER_SESSION_COOKIE,
  SESSION_COOKIE_MAX_AGE,
  clearHttpOnlyCookie,
  isSameOrigin,
  jsonReply,
  parseCookies,
  setHttpOnlyCookie,
} from '../../lib/store-cookies.ts';

export const GET: APIRoute = async ({ request, locals }) => {
  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  if (!isMedusaCatalogEnabled(env)) {
    return jsonReply(503, { signed_in: false, error: 'Customer accounts are not enabled on this storefront yet.' });
  }
  const token = parseCookies(request.headers.get('cookie'))[CUSTOMER_SESSION_COOKIE] ?? '';
  if (!token) {
    return jsonReply(200, { signed_in: false });
  }
  try {
    const res = await medusaStoreFetch(env, 'account', { method: 'GET', token });
    if (res.status === 401) {
      return jsonReply(200, { signed_in: false }, [clearHttpOnlyCookie(CUSTOMER_SESSION_COOKIE)]);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) return jsonReply(res.status, { signed_in: false, error: 'Could not load account.' });
    return jsonReply(200, { signed_in: true, ...(json as Record<string, unknown>) });
  } catch {
    return jsonReply(502, { signed_in: false, error: 'Account service unavailable.' });
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  if (!isSameOrigin(request)) {
    return jsonReply(403, { error: 'Cross-origin requests are not allowed.' });
  }

  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  if (!isMedusaCatalogEnabled(env)) {
    return jsonReply(503, { error: 'Customer accounts are not enabled on this storefront yet.' });
  }

  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[CUSTOMER_SESSION_COOKIE] ?? '';

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonReply(400, { error: 'Invalid JSON body.' });
  }

  const action = typeof body.action === 'string' ? body.action : '';

  try {
    if (action === 'request_code') {
      const res = await medusaStoreFetch(env, 'auth/code', {
        method: 'POST',
        body: { email: body.email },
      });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      return jsonReply(res.status, res.ok ? json : { error: json?.message ?? 'Could not send sign-in code.' });
    }

    if (action === 'verify_code') {
      const res = await medusaStoreFetch(env, 'auth/verify', {
        method: 'POST',
        body: { email: body.email, code: body.code },
      });
      const json = (await res.json().catch(() => null)) as {
        token?: string;
        customer?: unknown;
        message?: string;
      } | null;
      if (!res.ok || !json?.token) {
        return jsonReply(res.status, { error: json?.message ?? 'Invalid sign-in code.' });
      }
      return jsonReply(
        200,
        { signed_in: true, customer: json.customer },
        [setHttpOnlyCookie(CUSTOMER_SESSION_COOKIE, json.token, SESSION_COOKIE_MAX_AGE)],
      );
    }

    if (action === 'sign_out') {
      if (token) {
        await medusaStoreFetch(env, 'auth/sign-out', { method: 'POST', token }).catch(() => null);
      }
      return jsonReply(200, { signed_out: true }, [clearHttpOnlyCookie(CUSTOMER_SESSION_COOKIE)]);
    }

    return jsonReply(400, { error: 'Unknown account action.' });
  } catch {
    return jsonReply(502, { error: 'Could not reach the store server. Try again.' });
  }
};
