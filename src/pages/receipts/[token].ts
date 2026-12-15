import type { APIRoute } from 'astro';
import { fetchSignedReceipt } from '@/lib/receipt-proxy.mjs';

// Signed digital receipts linked from SMS (/receipts/<token>/),
// proxied from Medusa's GET /receipts/:token so SMS links stay on sunnyandranney.com.
export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) =>
  fetchSignedReceipt(locals.runtime.env, params.token ?? '', { method: 'GET' });

export const HEAD: APIRoute = async ({ params, locals }) =>
  fetchSignedReceipt(locals.runtime.env, params.token ?? '', { method: 'HEAD' });
