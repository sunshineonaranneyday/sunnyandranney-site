/**
 * Homepage hero selection and presentation logic.
 *
 * Guarantees the hero photo, link, alt text, and floating product card always belong to
 * the exact same in-stock product with a real photo, or fall back cleanly to the storefront
 * photo with no product card.
 */
import { displayName } from './sunny-side/product.mjs';

export const HERO_DEFAULT_IMAGE =
  'https://imagedelivery.net/ROYFuPmfN2vPS6mt5sCkZQ/about/sunny-ranney-storefront';
export const HERO_DEFAULT_ALT =
  'The Sunny & Ranney storefront in historic Roswell, Georgia';

const MIN_PREFERRED_IMAGE_PX = 400;
const MIN_AUTO_FURNITURE_PRICE = 100;
const MIN_AUTO_SECONDARY_PRICE = 50;

/** Format price matching the storefront's formatPriceShort ("$1,000", "$125.50"). */
export function formatHeroPrice(amount) {
  return amount % 1 === 0
    ? `$${amount.toLocaleString('en-US')}`
    : `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Extract the primary image object from a Shopify or Medusa storefront product. */
export function getHeroImage(product) {
  if (!product) return null;
  const raw =
    product.images?.edges?.[0]?.node ??
    (Array.isArray(product.images) ? product.images[0] : null);
  const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
  if (!/^https?:\/\//i.test(url)) return null;
  const width = Number.isFinite(raw?.width) && raw.width > 0 ? raw.width : null;
  const height = Number.isFinite(raw?.height) && raw.height > 0 ? raw.height : null;
  const altText = typeof raw?.altText === 'string' ? raw.altText.trim() : '';
  return { url, width, height, altText };
}

/** True when a product is currently available for sale. */
export function isProductInStock(product) {
  if (!product) return false;
  const variantNodes = Array.isArray(product.variants?.edges)
    ? product.variants.edges.map((e) => e?.node).filter(Boolean)
    : Array.isArray(product.variants)
      ? product.variants.filter(Boolean)
      : [];

  if (product.availableForSale === false) return false;
  if (variantNodes.length > 0) {
    const anyAvailable = variantNodes.some((v) => v.availableForSale !== false);
    if (!anyAvailable) return false;
  }
  return product.availableForSale === true || variantNodes.length > 0;
}

/** Parse current price and optional compare-at price from a storefront product. */
export function getProductPricing(product) {
  const rawPrice = product?.priceRange?.minVariantPrice?.amount;
  const price = Number.parseFloat(String(rawPrice ?? ''));
  if (!Number.isFinite(price) || price <= 0) return null;

  const variantNodes = Array.isArray(product?.variants?.edges)
    ? product.variants.edges.map((e) => e?.node).filter(Boolean)
    : [];
  const firstAvailableVariant = variantNodes.find((v) => v.availableForSale !== false) ?? variantNodes[0];

  const rawCompare =
    product?.compareAtPriceRange?.maxVariantPrice?.amount ??
    product?.compareAtPriceRange?.minVariantPrice?.amount ??
    firstAvailableVariant?.compareAtPrice?.amount;
  const parsedCompare = Number.parseFloat(String(rawCompare ?? ''));
  const compareAt = Number.isFinite(parsedCompare) && parsedCompare > price ? parsedCompare : null;

  return {
    price,
    priceFormatted: formatHeroPrice(price),
    compareAt,
    compareAtFormatted: compareAt ? formatHeroPrice(compareAt) : null,
  };
}

/** Check whether a product qualifies for the homepage hero under the given quality bar. */
export function isEligibleHeroProduct(product, { minPrice = 0, minImagePx = 0 } = {}) {
  if (!product) return false;
  const handle = typeof product.handle === 'string' ? product.handle.trim() : '';
  const title = typeof product.title === 'string' ? product.title.trim() : '';
  if (!handle || !title) return false;
  if (!isProductInStock(product)) return false;

  const image = getHeroImage(product);
  if (!image) return false;
  if (minImagePx > 0 && image.width !== null && image.height !== null) {
    if (Math.max(image.width, image.height) < minImagePx) return false;
  }

  const pricing = getProductPricing(product);
  if (!pricing || pricing.price < minPrice) return false;
  return true;
}

function pickFromCurated(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return (
    list.find((p) => isEligibleHeroProduct(p, { minImagePx: MIN_PREFERRED_IMAGE_PX })) ??
    list.find((p) => isEligibleHeroProduct(p)) ??
    null
  );
}

function pickFromAutomatic(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return (
    list.find((p) =>
      isEligibleHeroProduct(p, {
        minPrice: MIN_AUTO_FURNITURE_PRICE,
        minImagePx: MIN_PREFERRED_IMAGE_PX,
      }),
    ) ??
    list.find((p) => isEligibleHeroProduct(p, { minPrice: MIN_AUTO_SECONDARY_PRICE })) ??
    list.find((p) => isEligibleHeroProduct(p)) ??
    null
  );
}

function buildProductHero(product, source, badge) {
  const image = getHeroImage(product);
  const pricing = getProductPricing(product);
  const title = displayName(product.title);
  const href = `/shop/${product.handle.trim()}/`;

  return {
    source,
    product,
    imageUrl: image.url,
    imageWidth: image.width,
    imageHeight: image.height,
    imageAlt: image.altText || title,
    href,
    card: {
      badge,
      title,
      price: pricing.price,
      priceFormatted: pricing.priceFormatted,
      compareAt: pricing.compareAt,
      compareAtFormatted: pricing.compareAtFormatted,
      href,
    },
  };
}

/**
 * Resolve the homepage hero from candidate sources in strict priority order:
 * 1. Explicit `homepage-hero` collection (tag: hero)       -> "Featured"
 * 2. Pinned `hero.json` productHandle                      -> "Featured"
 * 3. Curated `staff-picks` collection                      -> "Staff Pick"
 * 4. Featured category collection (e.g. `living`)          -> "Bestseller"
 * 5. General catalog fallback                              -> "Featured"
 * 6. Roswell storefront photo with no product card         -> null card
 *
 * @param {{
 *   heroCollection?: any[],
 *   pinnedProduct?: any,
 *   staffPicks?: any[],
 *   collectionProducts?: any[],
 *   catalogProducts?: any[],
 *   fallbackImage?: string,
 *   fallbackAlt?: string,
 * }} [input]
 */
export function resolveHero({
  heroCollection = [],
  pinnedProduct = null,
  staffPicks = [],
  collectionProducts = [],
  catalogProducts = [],
  fallbackImage = HERO_DEFAULT_IMAGE,
  fallbackAlt = HERO_DEFAULT_ALT,
} = {}) {
  const fromHeroCollection = pickFromCurated(heroCollection);
  if (fromHeroCollection) {
    return buildProductHero(fromHeroCollection, 'homepage-hero', 'Featured');
  }

  const fromPinned = pinnedProduct ? pickFromCurated([pinnedProduct]) : null;
  if (fromPinned) {
    return buildProductHero(fromPinned, 'hero-setting', 'Featured');
  }

  const fromStaffPicks = pickFromCurated(staffPicks);
  if (fromStaffPicks) {
    return buildProductHero(fromStaffPicks, 'staff-picks', 'Staff Pick');
  }

  const fromCollection = pickFromAutomatic(collectionProducts);
  if (fromCollection) {
    return buildProductHero(fromCollection, 'collection', 'Bestseller');
  }

  const fromCatalog = pickFromAutomatic(catalogProducts);
  if (fromCatalog) {
    return buildProductHero(fromCatalog, 'catalog', 'Featured');
  }

  return {
    source: 'storefront',
    product: null,
    imageUrl: fallbackImage,
    imageWidth: null,
    imageHeight: null,
    imageAlt: fallbackAlt,
    href: '/shop/',
    card: null,
  };
}

/**
 * Load homepage hero and staff picks with isolated error handling so one failed
 * catalog lookup never blanks out the other sections, and lazy fallbacks only run
 * when curated sources have no eligible product.
 *
 * @param {{
 *   fetchHeroCollection: () => Promise<any[] | null | undefined>,
 *   fetchPinnedProduct?: (() => Promise<any>) | null,
 *   fetchStaffPicks: () => Promise<any[] | null | undefined>,
 *   fetchCategoryCollection: () => Promise<any[] | null | undefined>,
 *   fetchCatalog: () => Promise<any[] | null | undefined>,
 *   onError?: (label: string, error: unknown) => void,
 *   fallbackImage?: string,
 *   fallbackAlt?: string,
 * }} loaders
 */
export async function loadHero({
  fetchHeroCollection,
  fetchPinnedProduct = null,
  fetchStaffPicks,
  fetchCategoryCollection,
  fetchCatalog,
  onError = (label, err) => console.error(`[home] ${label} fetch failed:`, err),
  fallbackImage = HERO_DEFAULT_IMAGE,
  fallbackAlt = HERO_DEFAULT_ALT,
}) {
  const safeCall = async (label, fn, fallback) => {
    if (typeof fn !== 'function') return fallback;
    try {
      const value = await fn();
      return value ?? fallback;
    } catch (err) {
      onError(label, err);
      return fallback;
    }
  };

  const [heroCollection, staffPickProducts, pinnedProduct] = await Promise.all([
    safeCall('homepage-hero', fetchHeroCollection, []),
    safeCall('staff-picks', fetchStaffPicks, []),
    fetchPinnedProduct ? safeCall('hero pinned product', fetchPinnedProduct, null) : Promise.resolve(null),
  ]);

  let hero = resolveHero({
    heroCollection,
    pinnedProduct,
    staffPicks: staffPickProducts,
    fallbackImage,
    fallbackAlt,
  });

  if (!hero.product) {
    const collectionProducts = await safeCall('hero fallback collection', fetchCategoryCollection, []);
    hero = resolveHero({
      collectionProducts,
      fallbackImage,
      fallbackAlt,
    });
  }

  if (!hero.product) {
    const catalogProducts = await safeCall('hero catalog fallback', fetchCatalog, []);
    hero = resolveHero({
      catalogProducts,
      fallbackImage,
      fallbackAlt,
    });
  }

  return { hero, staffPickProducts };
}
