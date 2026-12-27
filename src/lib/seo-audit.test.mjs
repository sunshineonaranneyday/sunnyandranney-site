import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIVE_CATEGORIES,
  ACTIVE_CATEGORY_HANDLES,
  activeCategoriesFrom,
  CATEGORY_SEO,
  categoryHref,
  categoryPath,
  categoryUrl,
  getCategorySeo,
  shouldIncludeInSitemap,
} from './shop-categories.mjs';
import { resolveLegacyRedirect } from './redirects.ts';
import shopRedirectWorker from '../../workers/shop-redirect/src/index.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function extractJsonLd(html) {
  const out = [];
  for (const [, raw] of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    out.push(JSON.parse(raw));
  }
  return out;
}

test('every active nav category in collections.json has stock-aligned SEO metadata and safe lookup', () => {
  const collections = JSON.parse(read('src/content/settings/collections.json'));
  const derived = activeCategoriesFrom(collections);
  assert.deepEqual(derived, ACTIVE_CATEGORIES);
  assert.ok(derived.length >= 6, 'expected enabled showroom categories in collections.json');

  for (const col of derived) {
    assert.ok(
      Object.hasOwn(CATEGORY_SEO, col.handle),
      `enabled category "${col.handle}" should have handcrafted SEO metadata in shop-categories.mjs`,
    );
    const seo = getCategorySeo(col.handle, col.navLabel);
    assert.ok(seo.title.length <= 60, `${col.handle} title too long (${seo.title.length}): ${seo.title}`);
    assert.ok(seo.description.length <= 155, `${col.handle} description too long (${seo.description.length})`);
    assert.ok(seo.heading.length > 0, `${col.handle} needs an h1 heading`);
    assert.ok(seo.intro.length > 0, `${col.handle} needs an intro paragraph`);
    assert.ok(!seo.title.includes('—'), `${col.handle} title must not use em dashes`);
    assert.ok(!seo.description.includes('—'), `${col.handle} description must not use em dashes`);
    assert.ok(!seo.intro.includes('—'), `${col.handle} intro must not use em dashes`);
    assert.equal(categoryPath(col.handle), `/shop/category/${col.handle}/`);
    assert.equal(categoryUrl(col.handle), `https://sunnyandranney.com/shop/category/${col.handle}/`);
  }

  // Prototype-pollution safety: Object.prototype keys must fall back cleanly
  const protoFallback = getCategorySeo('constructor');
  assert.equal(protoFallback.label, 'Constructor');
  assert.equal(protoFallback.title, 'Constructor in Roswell, GA | Sunny & Ranney');
});

test('categoryHref uses /shop/category/ when active and falls back to /shop/?collection= when disabled', () => {
  assert.equal(categoryHref('living'), '/shop/category/living/');
  assert.equal(categoryHref('living', 'Sofas'), '/shop/category/living/?type=Sofas');

  const withoutRugs = ACTIVE_CATEGORY_HANDLES.filter((h) => h !== 'rugs-collection');
  assert.equal(categoryHref('rugs-collection', undefined, withoutRugs), '/shop/?collection=rugs-collection');
  assert.equal(categoryHref('living', 'Sofas', withoutRugs), '/shop/category/living/?type=Sofas');
  assert.equal(categoryHref('living', 'Coffee Tables', []), '/shop/?collection=living&type=Coffee+Tables');
});

test('legacy /collections/:handle only 301s to /shop/category/ when active, and worker never hardcodes stale category 301s', async () => {
  assert.equal(resolveLegacyRedirect('/collections/living'), '/shop/category/living/');
  assert.equal(resolveLegacyRedirect('/collections/rugs-collection'), '/shop/category/rugs-collection/');
  assert.equal(resolveLegacyRedirect('/collections/seating'), '/shop/?collection=seating');
  assert.equal(resolveLegacyRedirect('/collections/all'), '/shop/');

  // Turning off a seasonal category like holiday stops 301-redirecting to /shop/category/holiday/
  const withoutHoliday = ACTIVE_CATEGORY_HANDLES.filter((h) => h !== 'holiday');
  assert.equal(
    resolveLegacyRedirect('/collections/holiday', {}, { activeCategoryHandles: withoutHoliday }),
    '/shop/?collection=holiday',
  );

  // Manually-deployed shop.sunnyandranney.com worker always delegates via /shop/?collection=
  // so turning off Holiday in collections.json never creates a 301-to-404 on the worker.
  const workerHoliday = await shopRedirectWorker.fetch(
    new Request('https://shop.sunnyandranney.com/collections/holiday'),
    { CATALOG_SOURCE: 'medusa' },
  );
  assert.equal(workerHoliday.status, 301);
  assert.equal(workerHoliday.headers.get('location'), 'https://sunnyandranney.com/shop/?collection=holiday');
});

test('sitemap filter excludes noindex routes and exact redirects without over-matching prefixes', () => {
  const redirects = ['/home', '/events', '/about-us'];
  for (const blocked of [
    'https://sunnyandranney.com/text-consent/',
    'https://sunnyandranney.com/404/',
    'https://sunnyandranney.com/admin/',
    'https://sunnyandranney.com/admin/schedule/',
    'https://sunnyandranney.com/checkout/',
    'https://sunnyandranney.com/account/',
    'https://sunnyandranney.com/receipts/123/',
    'https://sunnyandranney.com/staff-calendar/abc/',
    'https://sunnyandranney.com/home/',
    'https://sunnyandranney.com/events/',
  ]) {
    assert.equal(shouldIncludeInSitemap(blocked, redirects), false, `${blocked} must be excluded from sitemap`);
  }

  for (const allowed of [
    'https://sunnyandranney.com/',
    'https://sunnyandranney.com/shop/',
    'https://sunnyandranney.com/shop/category/living/',
    'https://sunnyandranney.com/furniture-store-alpharetta-ga/',
    'https://sunnyandranney.com/home-decor/',
    'https://sunnyandranney.com/about/',
  ]) {
    assert.equal(shouldIncludeInSitemap(allowed, redirects), true, `${allowed} must stay in sitemap`);
  }
});

test('city pages and ShopCatalog have no em dashes, no "Whether you\'re", and valid SERP lengths', () => {
  const cityFiles = readdirSync(join(ROOT, 'src/pages'))
    .filter((f) => f.startsWith('furniture-store-') && f.endsWith('.astro'));
  assert.equal(cityFiles.length, 6);

  for (const file of cityFiles) {
    const text = read(`src/pages/${file}`);
    // Strip HTML/JS comments so we inspect rendered copy & props
    const visible = text.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!visible.includes('—'), `${file} visible copy must not contain em dashes`);
    assert.ok(!/Whether you're/i.test(visible), `${file} visible copy must not use "Whether you're"`);

    const titleMatch = text.match(/(?:const title =|title=)\s*['"]([^'"]+)['"]/);
    const descMatch = text.match(/(?:const description =|description=)\s*['"]([^'"]+)['"]/);
    assert.ok(titleMatch && descMatch, `${file} must have title and description`);
    assert.ok(titleMatch[1].length <= 62, `${file} title too long (${titleMatch[1].length}): ${titleMatch[1]}`);
    assert.ok(descMatch[1].length <= 155, `${file} description too long (${descMatch[1].length}): ${descMatch[1]}`);
    if (file !== 'furniture-store-roswell-ga.astro') {
      assert.match(titleMatch[1], /^Furniture Store Serving /, `${file} title should say "Serving"`);
    }
  }

  const cityComponent = read('src/components/CityLandingPage.astro')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!cityComponent.includes('—'), 'CityLandingPage.astro visible copy must not contain em dashes');

  const catalogMission = read('src/components/ShopCatalog.astro').match(
    /<p class="mission-reminder__text[\s\S]*?<\/p>/,
  );
  assert.ok(catalogMission && !catalogMission[0].includes('—'), 'ShopCatalog mission reminder must not use an em dash');
});

test('no hardcoded /shop/?collection= showroom links or invalid returnPolicyUrl remain in templates', () => {
  for (const file of [
    'src/components/Nav.astro',
    'src/components/Footer.astro',
    'src/components/CityLandingPage.astro',
    'src/pages/furniture-store-roswell-ga.astro',
    'src/pages/index.astro',
  ]) {
    const text = read(file);
    assert.ok(
      !/\/shop\/\?collection=(living|dining|bedroom|rugs-collection|art-mirrors|lighting-collection|soft-goods|holiday)\b/.test(text),
      `${file} must use categoryHref/categoryPath instead of /shop/?collection=`,
    );
  }

  for (const file of ['src/components/ShopCatalog.astro', 'src/pages/shop/[handle].astro']) {
    const text = read(file);
    assert.ok(!text.includes('returnPolicyUrl'), `${file} must use Schema.org merchantReturnLink, not returnPolicyUrl`);
  }
  assert.ok(read('src/pages/shop/[handle].astro').includes('merchantReturnLink'));
});

test('built dist/ HTML (when present) emits valid titles, canonicals, JSON-LD, and sitemap exclusions', (t) => {
  const distDir = join(ROOT, 'dist');
  const livingPath = join(distDir, 'shop/category/living/index.html');
  if (!existsSync(livingPath)) {
    t.skip('dist/shop/category/living/index.html not built in unit-test environment');
    return;
  }

  const livingHtml = readFileSync(livingPath, 'utf8');
  assert.match(livingHtml, /<title>Living Room Furniture in Roswell, GA \| Sunny &amp; Ranney<\/title>/);
  assert.match(livingHtml, /<link rel="canonical" href="https:\/\/sunnyandranney\.com\/shop\/category\/living\/"/);
  assert.match(livingHtml, /<meta name="robots" content="index, follow"/);
  const livingSchemas = extractJsonLd(livingHtml);
  const colPage = livingSchemas.find((s) => s['@type'] === 'CollectionPage');
  assert.ok(colPage && colPage.mainEntity?.['@type'] === 'ItemList' && colPage.mainEntity.numberOfItems > 0);
  assert.ok(livingSchemas.some((s) => s['@type'] === 'BreadcrumbList' && s.itemListElement.length === 3));
  assert.ok(!livingSchemas.some((s) => s['@type'] === 'FurnitureStore'));

  const homeHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  assert.ok(extractJsonLd(homeHtml).some((s) => s['@type'] === 'FurnitureStore' && s['@id'] === 'https://sunnyandranney.com/#store'));

  const visitHtml = readFileSync(join(distDir, 'visit/index.html'), 'utf8');
  assert.ok(extractJsonLd(visitHtml).some((s) => s['@type'] === 'FurnitureStore' && s['@id'] === 'https://sunnyandranney.com/#store'));

  const aboutHtml = readFileSync(join(distDir, 'about/index.html'), 'utf8');
  assert.ok(!(aboutHtml.split('</html>')[1] || '').includes('application/ld+json'));
  const soard = extractJsonLd(aboutHtml).find((s) => s['@type'] === 'NonprofitOrganization');
  assert.equal(soard?.funder?.['@id'], 'https://sunnyandranney.com/#store');

  const sitemapPath = join(distDir, 'sitemap-0.xml');
  if (existsSync(sitemapPath)) {
    const sitemap = readFileSync(sitemapPath, 'utf8');
    assert.ok(sitemap.includes('https://sunnyandranney.com/shop/category/living/'));
    assert.ok(!sitemap.includes('/text-consent/'));
    assert.ok(!sitemap.includes('/404/'));
  }
});
