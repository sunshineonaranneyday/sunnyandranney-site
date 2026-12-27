/**
 * Single source of truth for indexable shop category URLs, active category discovery
 * (derived from src/content/settings/collections.json), stock-verified SEO metadata,
 * safe category links, and sitemap inclusion rules.
 */
import collectionsConfig from '../content/settings/collections.json' with { type: 'json' };

export const SITE_ORIGIN = 'https://sunnyandranney.com';

export function categoryPath(handle) {
  return `/shop/category/${encodeURIComponent(handle)}/`;
}

export function categoryUrl(handle) {
  return `${SITE_ORIGIN}${categoryPath(handle)}`;
}

/**
 * Handcrafted local SEO metadata for each showroom category, verified against live stock.
 * Titles stay <= 60 chars, descriptions <= 155 chars, no em dashes.
 */
export const CATEGORY_SEO = Object.freeze({
  living: {
    label: 'Living',
    heading: 'Living Room Furniture',
    title: 'Living Room Furniture in Roswell, GA | Sunny & Ranney',
    description:
      'Shop designer sofas, sectionals, swivel chairs, and coffee tables in Roswell, GA. 100% of profits fund bedrooms for kids with special needs.',
    intro:
      'Hand-picked sofas, sectionals, swivel chairs, coffee tables, and consoles curated for North Atlanta homes. Visit our Historic Roswell showroom or shop online for free pickup.',
  },
  dining: {
    label: 'Dining',
    heading: 'Dining Room Furniture',
    title: 'Dining Tables & Chairs in Roswell, GA | Sunny & Ranney',
    description:
      'Shop dining tables, upholstered chairs, counter stools, cabinets, and sideboards in Roswell, GA. 100% of profits help kids with special needs.',
    intro:
      'Solid-wood dining tables, upholstered dining chairs, counter stools, cabinets, and sideboards selected for everyday meals and hosting.',
  },
  bedroom: {
    label: 'Bedroom',
    heading: 'Bedroom Furniture',
    title: 'Bedroom Furniture in Roswell, GA | Sunny & Ranney',
    description:
      'Shop upholstered beds, solid-wood dressers, nightstands, and accent chests in Roswell, GA. 100% of profits fund bedrooms for kids with special needs.',
    intro:
      'Upholstered beds, dressers, nightstands, and accent chests curated for primary suites and guest rooms from our Historic Roswell showroom.',
  },
  'art-mirrors': {
    label: 'Art & Mirrors',
    heading: 'Wall Art & Mirrors',
    title: 'Wall Art & Mirrors in Roswell, GA | Sunny & Ranney',
    description:
      'Shop wall art, statement mirrors, and decorative sculptures in Historic Roswell, GA. Every purchase supports Sunshine on a Ranney Day.',
    intro:
      'Wall art, statement mirrors, and decorative sculptures chosen to finish living rooms, foyers, and dining spaces.',
  },
  'rugs-collection': {
    label: 'Rugs',
    heading: 'Area Rugs',
    title: 'Area Rugs in Roswell, GA | Sunny & Ranney',
    description:
      'Shop modern abstract, textured, and natural-fiber area rugs in Roswell, GA. 100% of profits fund bedroom makeovers for kids with special needs.',
    intro:
      'Modern abstract, textured, and natural-fiber area rugs sized for living rooms, dining spaces, and bedrooms, available for free pickup in Historic Roswell.',
  },
  'lighting-collection': {
    label: 'Lighting',
    heading: 'Table & Floor Lamps',
    title: 'Table & Floor Lamps in Roswell, GA | Sunny & Ranney',
    description:
      'Shop ceramic, glass, metal, and travertine table and floor lamps in Roswell, GA. Every purchase funds bedrooms for kids with special needs.',
    intro:
      'Ceramic, glass, metal, and travertine table lamps and floor lamps curated to bring warm light to living rooms and bedrooms.',
  },
  'soft-goods': {
    label: 'Pillows & Throws',
    heading: 'Pillows & Throws',
    title: 'Throw Pillows & Blankets in Roswell, GA | Sunny & Ranney',
    description:
      'Shop cotton and linen throw pillows, blankets, and table linens in Roswell, GA. 100% of profits support Sunshine on a Ranney Day.',
    intro:
      'Cotton and linen throw pillows, woven blankets, and home textiles that refresh sofas, chairs, and beds in minutes.',
  },
  holiday: {
    label: 'Holiday',
    heading: 'Holiday & Seasonal Decor',
    title: 'Holiday Decor in Roswell, GA | Sunny & Ranney',
    description:
      'Shop ornaments, wreaths, candles, and seasonal tabletop decor in Historic Roswell, GA. Every purchase supports kids with special needs.',
    intro:
      'Seasonal ornaments, wreaths, candles, and tabletop accents from our Historic Roswell showroom, with 100% of profits supporting Sunshine on a Ranney Day.',
  },
});

export function getCategorySeo(handle, fallbackLabel) {
  if (Object.hasOwn(CATEGORY_SEO, handle)) {
    return { handle, ...CATEGORY_SEO[handle] };
  }
  const label =
    fallbackLabel ||
    String(handle)
      .split('-')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  return {
    handle,
    label,
    heading: label,
    title: `${label} in Roswell, GA | Sunny & Ranney`,
    description: `Shop curated ${label.toLowerCase()} at Sunny & Ranney in Historic Roswell, GA. 100% of profits fund bedrooms for kids with special needs.`,
    intro: `Curated ${label.toLowerCase()} hand-picked for North Atlanta homes from our Historic Roswell showroom.`,
  };
}

/**
 * Active indexable categories derived directly from collections.json (enabled + navLabel).
 * Disabling a seasonal category like holiday removes its page, nav link, footer link,
 * and /shop/category/<handle>/ links in lockstep.
 */
export function activeCategoriesFrom(collections = collectionsConfig) {
  return (collections ?? [])
    .filter((c) => c && c.enabled && c.navLabel)
    .sort((a, b) => a.order - b.order)
    .map((c) => ({ handle: c.handle, label: c.navLabel }));
}

export const ACTIVE_CATEGORIES = Object.freeze(activeCategoriesFrom(collectionsConfig));
export const ACTIVE_CATEGORY_HANDLES = Object.freeze(ACTIVE_CATEGORIES.map((c) => c.handle));

/**
 * Safe link helper for category cards and homepage hotspots:
 * returns /shop/category/<handle>/ when active, or falls back to /shop/?collection=<handle>
 * when a category is disabled so links never 404.
 */
export function categoryHref(handle, type, activeHandles = ACTIVE_CATEGORY_HANDLES) {
  const active = activeHandles instanceof Set ? activeHandles : new Set(activeHandles);
  if (active.has(handle)) {
    return `${categoryPath(handle)}${type ? `?type=${encodeURIComponent(type)}` : ''}`;
  }
  const params = new URLSearchParams({ collection: handle });
  if (type) params.set('type', type);
  return `/shop/?${params.toString()}`;
}

const SITEMAP_EXCLUDED_PREFIXES = [
  '/admin',
  '/receipts',
  '/checkout',
  '/account',
  '/text-consent',
  '/404',
  '/staff-calendar',
];

/** Pure sitemap inclusion predicate shared by astro.config.mjs and tests. */
export function shouldIncludeInSitemap(pageUrl, redirectPaths = []) {
  const path = new URL(pageUrl).pathname.replace(/\/$/, '') || '/';
  if (SITEMAP_EXCLUDED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) {
    return false;
  }
  return !redirectPaths.some((r) => path === r || path.startsWith(`${r}/`));
}
