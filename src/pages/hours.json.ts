import type { APIRoute } from 'astro';
import { getHoursStatic } from '@/lib/settings';

// Built with the static site from the exact same hours baked into visit.astro and Footer.astro,
// so the Store hours admin page can compare Admin hours against what the live website actually shows.
export const prerender = true;

export const GET: APIRoute = async () => {
  const hours = await getHoursStatic();
  const payload = {
    days: hours?.days ?? [],
    holidays: hours?.holidays ?? [],
    builtAt: new Date().toISOString(),
  };
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
  });
};
