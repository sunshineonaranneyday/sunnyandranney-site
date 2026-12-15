export const prerender = false;

import type { APIRoute } from 'astro';
import { isMedusaCatalogEnabled, medusaStoreFetch, type MedusaStoreEnv } from '../../lib/medusa-store.ts';

/** Live stock check for product pages when the website runs on Medusa. */
export const GET: APIRoute = async ({ url, locals }) => {
  const env = ((locals as { runtime?: { env?: MedusaStoreEnv } }).runtime?.env ?? process.env) as MedusaStoreEnv;
  if (!isMedusaCatalogEnabled(env)) {
    return new Response(JSON.stringify({ source: 'shopify', variants: {} }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
  const qs = new URLSearchParams();
  const handle = url.searchParams.get('handle')?.trim();
  const variantIds = url.searchParams.get('variant_ids')?.trim();
  if (handle) qs.set('handle', handle);
  if (variantIds) qs.set('variant_ids', variantIds);

  try {
    const res = await medusaStoreFetch(env, 'catalog/stock', { search: qs.toString() ? `?${qs}` : '' });
    const text = await res.text();
    return new Response(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Stock service unavailable', variants: {} }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
