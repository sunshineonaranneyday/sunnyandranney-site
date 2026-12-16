/**
 * Unified storefront catalog facade.
 * Reads from Medusa when `CATALOG_SOURCE=medusa`, or falls back to Shopify until
 * cutover weekend so the live website keeps running with zero interruption.
 */

import {
  fetchMedusaCatalog,
  isMedusaCatalogEnabled,
  type MedusaStoreEnv,
} from './medusa-store.ts';
import * as shopify from './shopify.ts';
import type { Product } from './shopify.ts';

export { formatPrice, formatPriceShort, getProductImage, isOnSale } from './shopify.ts';
export type { Product, ProductMedia, ProductVariant, ShopifyImage } from './shopify.ts';

/**
 * Tag aliases that mirror Shopify smart-collection rules on the Medusa catalog path
 * (e.g. Shopify's `homepage-hero` smart collection includes products tagged `hero`).
 */
export const COLLECTION_TAG_ALIASES: Record<string, string[]> = {
  'homepage-hero': ['hero'],
};

/**
 * Filter Medusa catalog products for a collection handle (including tag aliases) and
 * order them by best-selling rank so Medusa matches Shopify's `sortKey: BEST_SELLING`.
 */
export function selectMedusaCollectionProducts<
  T extends { handle: string; collectionHandle?: string | null; tags: string[] },
>(products: T[], handle: string, bestSellingHandles: string[] = [], limit = Infinity): T[] {
  const target = handle.toLowerCase();
  const acceptedTags = new Set([target, ...(COLLECTION_TAG_ALIASES[target] ?? [])]);
  const rankByHandle = new Map<string, number>();
  bestSellingHandles.forEach((h, idx) => {
    if (!rankByHandle.has(h)) rankByHandle.set(h, idx);
  });

  const matched = products
    .filter((p) => {
      const col = p.collectionHandle?.toLowerCase();
      if (col === target) return true;
      return p.tags.some((t) => acceptedTags.has(t.toLowerCase()));
    })
    .map((product, originalIndex) => ({
      product,
      originalIndex,
      rank: rankByHandle.get(product.handle) ?? Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => a.rank - b.rank || a.originalIndex - b.originalIndex)
    .map((entry) => entry.product);

  return Number.isFinite(limit) ? matched.slice(0, limit) : matched;
}

export async function getProducts(
  first = 24,
  cursor?: string,
  sortKey: 'BEST_SELLING' | 'CREATED_AT' = 'BEST_SELLING',
  env?: MedusaStoreEnv,
) {
  if (!isMedusaCatalogEnabled(env)) {
    return shopify.getProducts(first, cursor, sortKey);
  }
  const { products } = await fetchMedusaCatalog(env);
  const sorted =
    sortKey === 'CREATED_AT'
      ? [...products].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : products;
  return {
    products: sorted.slice(0, first),
    pageInfo: { hasNextPage: false, endCursor: '' },
  };
}

export async function getProductByHandle(handle: string, env?: MedusaStoreEnv): Promise<Product | null> {
  if (!isMedusaCatalogEnabled(env)) {
    return shopify.getProductByHandle(handle);
  }
  const { products, redirects } = await fetchMedusaCatalog(env);
  const resolved = redirects[handle] ?? handle;
  return products.find((p) => p.handle === resolved) ?? null;
}

export async function getCollectionByHandle(handle: string, limit = Infinity, env?: MedusaStoreEnv) {
  if (!isMedusaCatalogEnabled(env)) {
    return shopify.getCollectionByHandle(handle, limit);
  }
  const { products, best_selling_handles } = await fetchMedusaCatalog(env);
  const matched = selectMedusaCollectionProducts(products, handle, best_selling_handles, limit);

  if (matched.length === 0) return null;

  return {
    id: `col_${handle}`,
    title: matched[0]?.collectionTitle ?? handle.replace(/-/g, ' '),
    handle,
    description: '',
    image: null,
    products: matched,
    pageInfo: { hasNextPage: false, endCursor: '' },
  };
}

export async function getBestSellingHandles(env?: MedusaStoreEnv): Promise<string[]> {
  if (!isMedusaCatalogEnabled(env)) {
    return shopify.getBestSellingHandles();
  }
  const { best_selling_handles } = await fetchMedusaCatalog(env);
  return best_selling_handles;
}
