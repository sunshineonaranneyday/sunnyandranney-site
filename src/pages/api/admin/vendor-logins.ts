import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import { listLogins, loginKeyConfigured, removeLogin, saveLogin } from '@/lib/vendor-logins.mjs';

export const prerender = false;

/** Which vendors have a portal login saved: usernames and dates, never passwords. */
export const GET: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  return json({ logins: await listLogins(dbOf(context)) });
};

/** Adds or changes a vendor's portal login. A blank password keeps the saved one. */
export const POST: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const env = context.locals.runtime.env;
  if (!loginKeyConfigured(env)) return json({ error: 'Portal logins can’t be saved until VENDOR_LOGIN_KEY is set.' }, 503);
  const body = await readJson(context.request);
  if (!body) return json({ error: 'That didn’t save.' }, 400);
  const problem = await saveLogin(dbOf(context), env.VENDOR_LOGIN_KEY, body, admin.email);
  return problem ? json({ error: problem }, 400) : json({ ok: true });
};

/** Forgets a vendor's portal login. */
export const DELETE: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  if (!body || typeof body.vendor_id !== 'string') return json({ error: 'Which vendor?' }, 400);
  await removeLogin(dbOf(context), body.vendor_id);
  return json({ ok: true });
};
