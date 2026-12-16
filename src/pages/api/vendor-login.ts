import type { APIRoute } from 'astro';
import { dbOf } from '@/lib/admin-http';
import { answerLoginRequest } from '@/lib/vendor-login-for-medusa.mjs';

export const prerender = false;

/**
 * Medusa's server asks here for a vendor's dealer portal login, saved on Admin > Vendors, when
 * it reads that vendor. Not an admin page: Medusa has no Access sign-in, so it proves itself
 * with VENDOR_LOGIN_READ_KEY instead (src/lib/vendor-login-for-medusa.mjs).
 */
export const POST: APIRoute = async (context) => {
  const env = context.locals.runtime.env;
  let body: unknown = null;
  try {
    body = await context.request.json();
  } catch {
    // An unreadable body is the same as no vendor: answered 400 below, after the key.
  }
  let answer: { status: number; body: unknown };
  try {
    answer = await answerLoginRequest({ authorization: context.request.headers.get('authorization'), body, env, db: dbOf(context) });
  } catch (err) {
    // The database failed: log what broke (never a login) and say so plainly.
    console.error('vendor-login: reading the saved login failed', err instanceof Error ? err.message : err);
    answer = { status: 500, body: { error: 'The admin couldn’t read its saved logins. Try again in a minute.' } };
  }
  return new Response(JSON.stringify(answer.body), {
    status: answer.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
};
