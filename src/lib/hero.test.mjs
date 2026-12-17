import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HERO_DEFAULT_ALT,
  HERO_DEFAULT_IMAGE,
  formatHeroPrice,
  getHeroImage,
  getProductPricing,
  isEligibleHeroProduct,
  isProductInStock,
  loadHero,
  resolveHero,
} from './hero.mjs';
import { COLLECTION_TAG_ALIASES, selectMedusaCollectionProducts } from './storefront.ts';

function makeProduct(overrides = {}) {
  const {
    handle = 'destiny-sofa-pebble-elmt',
    title = '90"Destiny Sofa with Wood Front - Pebble - ELMT',
    availableForSale = true,
    price = '1000.0',
    compareAt = null,
    imageUrl = 'https://cdn.shopify.com/s/files/1/0930/2117/6092/files/sofa.jpg',
    imageWidth = 1200,
    imageHeight = 900,
    imageAlt = '',
    variants,
  } = overrides;

  return {
    handle,
    title,
    availableForSale,
    priceRange: {
      minVariantPrice: { amount: price, currencyCode: 'USD' },
    },
    compareAtPriceRange: compareAt
      ? { minVariantPrice: { amount: compareAt, currencyCode: 'USD' } }
      : { minVariantPrice: { amount: '0.0', currencyCode: 'USD' } },
    images: {
      edges: imageUrl
        ? [{ node: { url: imageUrl, width: imageWidth, height: imageHeight, altText: imageAlt } }]
        : [],
    },
    variants: {
      edges: (variants ?? [{ availableForSale }]).map((v) => ({ node: v })),
    },
  };
}

test('never pairs a product card with a mismatched photo or an imageless product', () => {
  const radioNoPhoto = makeProduct({
    handle: '1951-sparton-radio-w-aux-or-bt',
    title: '1951 Sparton Radio w/Aux or BT',
    price: '125.0',
    imageUrl: null,
  });

  const hero = resolveHero({
    heroCollection: [],
    pinnedProduct: null,
    staffPicks: [],
    collectionProducts: [],
    catalogProducts: [radioNoPhoto],
  });

  assert.equal(hero.source, 'storefront');
  assert.equal(hero.product, null);
  assert.equal(hero.card, null);
  assert.equal(hero.imageUrl, HERO_DEFAULT_IMAGE);
  assert.equal(hero.imageAlt, HERO_DEFAULT_ALT);
  assert.equal(hero.href, '/shop/');
});

test('prefers homepage-hero first, skipping sold-out or imageless items', () => {
  const soldOutHero = makeProduct({ handle: 'sold-out-sofa', availableForSale: false });
  const noImgHero = makeProduct({ handle: 'no-img-sofa', imageUrl: null });
  const liveHero = makeProduct({
    handle: 'vito-swivel-chair-pebble-brown-elmt',
    title: 'Vito Swivel Chair -Dk Brown - ELMT',
    price: '500.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/vito.jpg',
  });

  const hero = resolveHero({
    heroCollection: [soldOutHero, noImgHero, liveHero],
    staffPicks: [makeProduct()],
  });

  assert.equal(hero.source, 'homepage-hero');
  assert.equal(hero.imageUrl, 'https://cdn.shopify.com/s/files/1/vito.jpg');
  assert.equal(hero.href, '/shop/vito-swivel-chair-pebble-brown-elmt/');
  assert.equal(hero.card.href, hero.href);
  assert.equal(hero.card.badge, 'Featured');
  assert.equal(hero.card.title, 'Vito Swivel Chair, Dk Brown');
  assert.equal(hero.card.priceFormatted, '$500');
  assert.equal(hero.imageAlt, 'Vito Swivel Chair, Dk Brown');
});

test('falls back from empty homepage-hero and deleted pinned handle to staff picks', () => {
  const soldOutPick = makeProduct({ handle: 'sold-out-table', availableForSale: false });
  const livePick = makeProduct({
    handle: 'destiny-sofa-with-wood-front-pebble-elmt',
    title: '90"Destiny Sofa with Wood Front - Pebble - ELMT',
    price: '1000.0',
    compareAt: '1400.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/destiny.png',
  });

  const hero = resolveHero({
    heroCollection: [],
    pinnedProduct: null,
    staffPicks: [soldOutPick, livePick],
  });

  assert.equal(hero.source, 'staff-picks');
  assert.equal(hero.imageUrl, 'https://cdn.shopify.com/s/files/1/destiny.png');
  assert.equal(hero.href, '/shop/destiny-sofa-with-wood-front-pebble-elmt/');
  assert.equal(hero.card.badge, 'Staff Pick');
  assert.equal(hero.card.title, '90" Destiny Sofa with Wood Front, Pebble');
  assert.equal(hero.card.priceFormatted, '$1,000');
  assert.equal(hero.card.compareAtFormatted, '$1,400');
});

test('uses pinned product own image when homepage-hero is empty and pinned product is in stock', () => {
  const pinned = makeProduct({
    handle: 'hampton-sofa',
    title: 'Hampton Sofa - Tan - ELMT',
    price: '1300.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/hampton-live.jpg',
    imageAlt: 'Tan leather Hampton sofa',
  });

  const hero = resolveHero({
    heroCollection: [],
    pinnedProduct: pinned,
    staffPicks: [makeProduct()],
  });

  assert.equal(hero.source, 'hero-setting');
  assert.equal(hero.imageUrl, 'https://cdn.shopify.com/s/files/1/hampton-live.jpg');
  assert.equal(hero.imageAlt, 'Tan leather Hampton sofa');
  assert.equal(hero.card.badge, 'Featured');
  assert.equal(hero.card.priceFormatted, '$1,300');
});

test('skips cheap accessories and tiny thumbnails in automatic fallbacks', () => {
  const hairTie = makeProduct({
    handle: 'hair-spiral-pack',
    title: 'Heart Shaped Hair Spiral Pack - L&R',
    price: '2.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/hair.jpg',
    imageWidth: 900,
    imageHeight: 900,
  });
  const tinyThumb = makeProduct({
    handle: 'tiny-lamp',
    title: 'Table Lamp',
    price: '150.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/tiny.jpg',
    imageWidth: 100,
    imageHeight: 100,
  });
  const realSofa = makeProduct({
    handle: 'napa-dining-table-ssf',
    title: 'Napa Dining Table - Sand - SSF',
    price: '1050.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/napa.jpg',
    imageWidth: 1200,
    imageHeight: 900,
  });

  const hero = resolveHero({
    collectionProducts: [hairTie, tinyThumb, realSofa],
  });

  assert.equal(hero.source, 'collection');
  assert.equal(hero.card.badge, 'Bestseller');
  assert.equal(hero.href, '/shop/napa-dining-table-ssf/');
  assert.equal(hero.imageUrl, 'https://cdn.shopify.com/s/files/1/napa.jpg');
  assert.equal(hero.card.title, 'Napa Dining Table, Sand');
  assert.equal(hero.card.priceFormatted, '$1,050');
});

test('skips products whose variants are all unavailable even if top-level flag is true', () => {
  const stale = makeProduct({
    availableForSale: true,
    variants: [{ availableForSale: false }],
  });
  assert.equal(isProductInStock(stale), false);
  assert.equal(isEligibleHeroProduct(stale), false);
});

test('rejects invalid image URLs and non-positive prices, and formats prices with commas', () => {
  assert.equal(getHeroImage(makeProduct({ imageUrl: '' })), null);
  assert.equal(getHeroImage(makeProduct({ imageUrl: 'javascript:alert(1)' })), null);
  assert.equal(getProductPricing(makeProduct({ price: '0.0' })), null);
  assert.equal(getProductPricing(makeProduct({ price: '-5' })), null);
  assert.equal(formatHeroPrice(1000), '$1,000');
  assert.equal(formatHeroPrice(1249.5), '$1,249.50');
});

test('loadHero isolates fetch errors so a failed hero lookup does not wipe out staff picks', async () => {
  const errors = [];
  let categoryCalled = false;
  let catalogCalled = false;
  const pick = makeProduct({
    handle: 'knox-nesting-table',
    title: 'Knox Nesting Table Set - Natural - JFN',
    price: '375.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/knox.png',
  });

  const { hero, staffPickProducts } = await loadHero({
    fetchHeroCollection: async () => {
      throw new Error('Shopify 503');
    },
    fetchPinnedProduct: async () => {
      throw new Error('timeout');
    },
    fetchStaffPicks: async () => [pick],
    fetchCategoryCollection: async () => {
      categoryCalled = true;
      return [];
    },
    fetchCatalog: async () => {
      catalogCalled = true;
      return [];
    },
    onError: (label, err) => errors.push({ label, msg: err.message }),
  });

  assert.equal(staffPickProducts.length, 1);
  assert.equal(hero.source, 'staff-picks');
  assert.equal(hero.href, '/shop/knox-nesting-table/');
  assert.equal(categoryCalled, false);
  assert.equal(catalogCalled, false);
  assert.deepEqual(
    errors.map((e) => e.label),
    ['homepage-hero', 'hero pinned product'],
  );
});

test('loadHero falls through lazily to category collection then catalog then storefront', async () => {
  const livingBest = makeProduct({
    handle: 'living-best',
    title: 'Living Bestseller Sofa - ELMT',
    price: '1200.0',
    imageUrl: 'https://cdn.shopify.com/s/files/1/living.jpg',
  });
  let catalogCalled = false;

  const fromCategory = await loadHero({
    fetchHeroCollection: async () => [],
    fetchStaffPicks: async () => [],
    fetchCategoryCollection: async () => [livingBest],
    fetchCatalog: async () => {
      catalogCalled = true;
      return [];
    },
    onError: () => {},
  });

  assert.equal(fromCategory.hero.source, 'collection');
  assert.equal(fromCategory.hero.card.badge, 'Bestseller');
  assert.equal(catalogCalled, false);

  const fromStorefront = await loadHero({
    fetchHeroCollection: async () => [],
    fetchStaffPicks: async () => [],
    fetchCategoryCollection: async () => [],
    fetchCatalog: async () => [],
    onError: () => {},
  });

  assert.equal(fromStorefront.hero.source, 'storefront');
  assert.equal(fromStorefront.hero.card, null);
  assert.equal(fromStorefront.hero.imageUrl, HERO_DEFAULT_IMAGE);
});

test('Medusa collection lookup matches homepage-hero via hero tag alias and sorts by best_selling_handles', () => {
  assert.deepEqual(COLLECTION_TAG_ALIASES['homepage-hero'], ['hero']);

  const catalog = [
    { handle: 'unranked-sofa', collectionHandle: 'living', tags: [] },
    { handle: 'second-best', collectionHandle: 'living', tags: ['hero'] },
    { handle: 'top-seller', collectionHandle: 'living', tags: ['Hero'] },
    { handle: 'other-room', collectionHandle: 'dining', tags: [] },
  ];
  const bestSelling = ['top-seller', 'second-best'];

  const heroMatches = selectMedusaCollectionProducts(catalog, 'homepage-hero', bestSelling, 10);
  assert.deepEqual(
    heroMatches.map((p) => p.handle),
    ['top-seller', 'second-best'],
  );

  const livingMatches = selectMedusaCollectionProducts(catalog, 'living', bestSelling, 2);
  assert.deepEqual(
    livingMatches.map((p) => p.handle),
    ['top-seller', 'second-best'],
  );
});
