import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MEDUSA_PATH } from './medusa-admin.ts';

const ADMIN_PAGES = new URL('../pages/admin/', import.meta.url);

test('sold furniture and order emails pages guard manager role, avoid inline handlers, and only call allowed Medusa proxy paths', () => {
  for (const file of ['receiving/sold-furniture/index.astro', 'buying/order-emails/index.astro']) {
    const src = readFileSync(new URL(file, ADMIN_PAGES), 'utf8');
    assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/, `${file} must guard manager role`);
    const markup = src
      .replace(/^---[\s\S]*?\n---\s*\n/, '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    assert.doesNotMatch(markup, /<[a-z][^>]*\son[a-z]+\s*=/i, `${file} must not use inline HTML event handlers`);
    for (const match of src.matchAll(/\/api\/admin\/medusa\/([^'"`\s?]+)/g)) {
      const staticPath = match[1].replace(/\$\{[^}]+\}/g, 'sample_id');
      assert.match(staticPath, MEDUSA_PATH, `${file} calls disallowed proxy path ${match[1]}`);
    }
  }

  const receivingSrc = readFileSync(new URL('receiving/index.astro', ADMIN_PAGES), 'utf8');
  assert.match(receivingSrc, /href="\/admin\/receiving\/sold-furniture\/"/);

  const orderEmailsSrc = readFileSync(new URL('buying/order-emails/index.astro', ADMIN_PAGES), 'utf8');
  assert.match(orderEmailsSrc, /purchasing\/shopify-search/);
  assert.match(orderEmailsSrc, /purchasing\/shopify-import-product/);
});
