/**
 * Website storefront client for Medusa (`GET /store/catalog`, `/store/checkout/*`,
 * `/store/auth/*`, `/store/account`). Uses the public Website publishable API key
 * (never the admin key). Active whenever `CATALOG_SOURCE=medusa`.
 */

import type { ShopifyCart, ShopifyCartLine } from '@/lib/cart/types';
import type { Product } from '@/lib/shopify';

export interface MedusaStoreEnv {
  CATALOG_SOURCE?: string;
  PUBLIC_CATALOG_SOURCE?: string;
  MEDUSA_BACKEND_URL?: string;
  PUBLIC_MEDUSA_BACKEND_URL?: string;
  MEDUSA_PUBLISHABLE_KEY?: string;
  PUBLIC_MEDUSA_PUBLISHABLE_KEY?: string;
}

export function runtimeEnv(override?: MedusaStoreEnv): MedusaStoreEnv {
  if (override && Object.keys(override).length > 0) return override;
  const metaEnv = (import.meta as unknown as { env?: MedusaStoreEnv }).env ?? {};
  const procEnv = typeof process !== 'undefined' ? (process.env as MedusaStoreEnv) : {};
  return {
    CATALOG_SOURCE: procEnv.CATALOG_SOURCE ?? metaEnv.CATALOG_SOURCE,
    PUBLIC_CATALOG_SOURCE: procEnv.PUBLIC_CATALOG_SOURCE ?? metaEnv.PUBLIC_CATALOG_SOURCE,
    MEDUSA_BACKEND_URL: procEnv.MEDUSA_BACKEND_URL ?? metaEnv.MEDUSA_BACKEND_URL,
    PUBLIC_MEDUSA_BACKEND_URL: procEnv.PUBLIC_MEDUSA_BACKEND_URL ?? metaEnv.PUBLIC_MEDUSA_BACKEND_URL,
    MEDUSA_PUBLISHABLE_KEY: procEnv.MEDUSA_PUBLISHABLE_KEY ?? metaEnv.MEDUSA_PUBLISHABLE_KEY,
    PUBLIC_MEDUSA_PUBLISHABLE_KEY: procEnv.PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? metaEnv.PUBLIC_MEDUSA_PUBLISHABLE_KEY,
  };
}

export function isMedusaCatalogEnabled(env?: MedusaStoreEnv): boolean {
  const e = runtimeEnv(env);
  const src = (e.CATALOG_SOURCE || e.PUBLIC_CATALOG_SOURCE || '').trim().toLowerCase();
  return src === 'medusa';
}

export function medusaStoreBase(env?: MedusaStoreEnv): string {
  const e = runtimeEnv(env);
  return (e.MEDUSA_BACKEND_URL || e.PUBLIC_MEDUSA_BACKEND_URL || '').replace(/\/+$/, '');
}

export function medusaPublishableKey(env?: MedusaStoreEnv): string {
  const e = runtimeEnv(env);
  return (e.MEDUSA_PUBLISHABLE_KEY || e.PUBLIC_MEDUSA_PUBLISHABLE_KEY || '').trim();
}

export async function medusaStoreFetch(
  env: MedusaStoreEnv | undefined,
  path: string,
  init: {
    method?: 'GET' | 'POST';
    body?: unknown;
    search?: string;
    token?: string | null;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  const base = medusaStoreBase(env);
  const key = medusaPublishableKey(env);
  if (!base) {
    throw new Error('MEDUSA_BACKEND_URL is not configured');
  }
  const url = `${base}/store/${path.replace(/^\/+/, '').replace(/\/+$/, '')}${init.search ?? ''}`;
  const headers: Record<string, string> = {};
  if (key) headers['x-publishable-api-key'] = key;
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';

  return fetch(url, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
  });
}

export interface MedusaCatalogProduct extends Product {
  collectionHandle?: string | null;
  collectionTitle?: string | null;
}

export interface MedusaCatalogPayload {
  products: MedusaCatalogProduct[];
  best_selling_handles: string[];
  redirects: Record<string, string>;
}

let cachedCatalog: { at: number; data: MedusaCatalogPayload } | null = null;

export async function fetchMedusaCatalog(env?: MedusaStoreEnv): Promise<MedusaCatalogPayload> {
  if (cachedCatalog && Date.now() - cachedCatalog.at < 30_000) {
    return cachedCatalog.data;
  }
  const res = await medusaStoreFetch(env, 'catalog', { timeoutMs: 25_000 });
  if (!res.ok) {
    throw new Error(`Medusa catalog answered ${res.status}`);
  }
  const data = (await res.json()) as MedusaCatalogPayload;
  cachedCatalog = { at: Date.now(), data };
  return data;
}

export interface MedusaWebCartLine {
  id: string;
  variant_id: string;
  sku: string | null;
  quantity: number;
  unit_price_cents: number;
  compare_at_cents: number | null;
  line_total_cents: number;
  available: number;
  available_for_sale: boolean;
  variant_title: string;
  product_id: string;
  product_title: string;
  product_handle: string;
  thumbnail: string | null;
}

export interface MedusaWebCart {
  id: string;
  status: 'open' | 'completed' | 'abandoned';
  email: string | null;
  signed_in_email: string | null;
  customer_name: string | null;
  phone: string | null;
  fulfillment_method: 'pickup' | 'shipping';
  pickup_location: 'store' | 'warehouse';
  shipping_address: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    postal_code: string;
  } | null;
  lines: MedusaWebCartLine[];
  total_quantity: number;
  subtotal_cents: number;
  tax_cents: number;
  tax_rate_bps: number;
  total_cents: number;
  gift_card: {
    account_id: string;
    last4: string;
    balance_cents: number;
    applied_cents: number;
  } | null;
  store_credit_available_cents: number;
  use_store_credit: boolean;
  store_credit_applied_cents: number;
  balance_due_cents: number;
  has_unavailable: boolean;
  payment_intent_id: string | null;
  sale_id: string | null;
  receipt_number: string | null;
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

/** Convert Medusa's WebCart into the CartDrawer's expected Cart payload shape. */
export function toDrawerCart(cart: MedusaWebCart | null): ShopifyCart | null {
  if (!cart) return null;
  const edges: Array<{ node: ShopifyCartLine }> = cart.lines.map((l) => ({
    node: {
      id: l.id,
      quantity: l.quantity,
      merchandise: {
        id: l.variant_id,
        title: l.variant_title || 'Default Title',
        availableForSale: l.available_for_sale,
        quantityAvailable: l.available,
        price: { amount: dollars(l.unit_price_cents), currencyCode: 'USD' },
        compareAtPrice: l.compare_at_cents
          ? { amount: dollars(l.compare_at_cents), currencyCode: 'USD' }
          : null,
        image: l.thumbnail ? { url: l.thumbnail, altText: l.product_title } : null,
        product: {
          title: l.product_title,
          handle: l.product_handle,
          featuredImage: l.thumbnail ? { url: l.thumbnail, altText: l.product_title } : null,
        },
      },
      cost: {
        totalAmount: { amount: dollars(l.line_total_cents), currencyCode: 'USD' },
        amountPerQuantity: { amount: dollars(l.unit_price_cents), currencyCode: 'USD' },
        compareAtAmountPerQuantity: l.compare_at_cents
          ? { amount: dollars(l.compare_at_cents), currencyCode: 'USD' }
          : null,
      },
    },
  }));

  return {
    id: cart.id,
    checkoutUrl: '/checkout/',
    totalQuantity: cart.total_quantity,
    cost: {
      subtotalAmount: { amount: dollars(cart.subtotal_cents), currencyCode: 'USD' },
      totalAmount: { amount: dollars(cart.total_cents), currencyCode: 'USD' },
    },
    lines: { edges },
  };
}
