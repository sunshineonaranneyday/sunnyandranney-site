/**
 * Peter, December 14 2026: the admin site makes no mention of Shopify unless he asks for one.
 * Every admin page's shown text, with code comments taken out, must leave the name out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../', import.meta.url).pathname;

function* astroFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* astroFiles(path);
    else if (entry.name.endsWith('.astro')) yield path;
  }
}

const withoutComments = (text) =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

test('no admin page names Shopify', () => {
  const pages = [
    ...astroFiles(join(root, 'pages/admin')),
    join(root, 'layouts/AdminBase.astro'),
    join(root, 'lib/admin/shell.ts'),
  ];
  const named = pages.filter((path) => /Shopify/.test(withoutComments(readFileSync(path, 'utf8'))));
  assert.deepEqual(named.map((path) => path.slice(root.length)), []);
});

test('the shown words the admin pages take from these files leave it out too', async () => {
  const { unpickable, NO_PHOTO_WHY } = await import('./sunny-side/catalog.mjs');
  assert.doesNotMatch(`${unpickable({ qty: 1, photos: [] })} ${NO_PHOTO_WHY}`, /Shopify/);
  const { stockNote } = await import('./buying.ts');
  const now = new Date('2026-12-14T12:00:00Z');
  for (const as_of of ['2026-12-14T07:00:00Z', '2026-12-01T07:00:00Z']) {
    assert.doesNotMatch(stockNote({ stock: { from: 'shopify', as_of } }, now).text, /Shopify/);
  }
});
