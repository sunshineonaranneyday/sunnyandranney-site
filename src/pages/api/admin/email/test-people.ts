import type { APIRoute } from 'astro';
import { dbOf, json, readJson, requireRole } from '@/lib/admin-http';
import { loadStaffAvatars } from '@/lib/admin/staff-avatars.mjs';
import { checkPerson, cleanPerson, testPeople } from '@/lib/sunny-side/testers.mjs';
import { addPerson, listPeople, removePerson } from '@/lib/sunny-side/test-store.mjs';

export const prerender = false;

async function withAvatars(env: App.Locals['runtime']['env'], people: Array<{ name: string; email: string; you?: boolean }>) {
  const avatars = await loadStaffAvatars(env);
  return people.map((p) => {
    const av = avatars.forPerson({ name: p.name, email: p.email }, { px: 40 });
    return { ...p, avatarUrl: av.url, avatarUrl2x: av.url2x };
  });
}

/**
 * Puts someone on the list a weekly email's test can go to. Managers only: a test makes each person
 * on it a Kit subscriber (readyTester), and the real send goes to every subscriber.
 */
export const PUT: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  const person = cleanPerson(body ?? {});
  const db = dbOf(context);
  const errors = checkPerson(person, testPeople(await listPeople(db), admin.email));
  if (Object.keys(errors).length) return json({ error: Object.values(errors)[0], errors }, 422);
  await addPerson(db, { ...person, by: admin.email, now: new Date().toISOString() });
  const people = await withAvatars(context.locals.runtime.env, testPeople(await listPeople(db), admin.email));
  return json({ ok: true, person, people });
};

/** Takes someone off the list. Managers only. */
export const DELETE: APIRoute = async (context) => {
  const admin = requireRole(context.locals, 'manager');
  if (admin instanceof Response) return admin;
  const body = await readJson(context.request);
  const email = String(body?.email ?? '').trim().toLowerCase();
  if (!email) return json({ error: 'Invalid request' }, 400);
  const db = dbOf(context);
  await removePerson(db, email);
  const people = await withAvatars(context.locals.runtime.env, testPeople(await listPeople(db), admin.email));
  return json({ ok: true, people });
};
