export const prerender = false;

import type { APIRoute } from 'astro';
import { medusaStoreFetch, type MedusaStoreEnv } from '@/lib/medusa-store';

const SESSION_COOKIE = 'sr_customer_session';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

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

export const GET: APIRoute = async ({ request, locals }) => {
  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE] ?? '';
  if (!token) {
    return reply(200, { signed_in: false });
  }
  try {
    const res = await medusaStoreFetch(env, 'account', { method: 'GET', token });
    if (res.status === 401) {
      return reply(200, { signed_in: false }, [
        `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      ]);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) return reply(res.status, { signed_in: false, error: 'Could not load account.' });
    return reply(200, { signed_in: true, ...(json as Record<string, unknown>) });
  } catch {
    return reply(502, { signed_in: false, error: 'Account service unavailable.' });
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (origin && host && new URL(origin).host !== host) {
    return reply(403, { error: 'Cross-origin requests are not allowed.' });
  }

  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE] ?? '';

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return reply(400, { error: 'Invalid JSON body.' });
  }

  const action = typeof body.action === 'string' ? body.action : '';

  try {
    if (action === 'request_code') {
      const res = await medusaStoreFetch(env, 'auth/code', {
        method: 'POST',
        body: { email: body.email },
      });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      return reply(res.status, res.ok ? json : { error: json?.message ?? 'Could not send sign-in code.' });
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
        return reply(res.status, { error: json?.message ?? 'Invalid sign-in code.' });
      }
      return reply(
        200,
        { signed_in: true, customer: json.customer },
        [`${SESSION_COOKIE}=${encodeURIComponent(json.token)}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`],
      );
    }

    if (action === 'sign_out') {
      if (token) {
        await medusaStoreFetch(env, 'auth/sign-out', { method: 'POST', token }).catch(() => null);
      }
      return reply(200, { signed_out: true }, [
        `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      ]);
    }

    return reply(400, { error: 'Unknown account action.' });
  } catch {
    return reply(502, { error: 'Could not reach the store server. Try again.' });
  }
};
