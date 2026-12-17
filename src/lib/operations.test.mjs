import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { BOOKS_PAGES } from './books.ts';
import { MEDUSA_PATH } from './medusa-admin.ts';
import {
  PAYBACK_METHODS,
  caseTypeLabel,
  eventKindLabel,
  formatPhone,
  isBouncedCheckCase,
  isFailedRefundCase,
  oneOf,
  otbUsedPercent,
} from './operations.ts';

const ADMIN_PAGES = new URL('../pages/admin/', import.meta.url);

function walkAstro(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const url = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dir);
    if (entry.isDirectory()) return walkAstro(url);
    return entry.name.endsWith('.astro') ? [url] : [];
  });
}

test('caseTypeLabel maps known ledger cases and formats unknown ones', () => {
  assert.equal(caseTypeLabel('drawer_variance'), 'Cash drawer variance');
  assert.equal(caseTypeLabel('tender_mismatch'), 'Tender or bounced check');
  assert.equal(caseTypeLabel('some_future_case'), 'some future case');
});

test('eventKindLabel maps POS event kinds to plain English', () => {
  assert.equal(eventKindLabel('sale'), 'Register sale');
  assert.equal(eventKindLabel('shift_close'), 'Drawer close');
  assert.equal(eventKindLabel('custom_event'), 'custom event');
});

test('isBouncedCheckCase identifies bounced check ledger cases', () => {
  assert.equal(isBouncedCheckCase({ type: 'tender_mismatch', reference: 'bounced_check:tnd_1' }), true);
  assert.equal(isBouncedCheckCase({ type: 'tender_mismatch', reference: 'sale:sal_1' }), false);
  assert.equal(isBouncedCheckCase({ type: 'drawer_variance', reference: 'bounced_check:tnd_1' }), false);
});

test('formatPhone renders US 10- and 11-digit numbers cleanly', () => {
  assert.equal(formatPhone('+14045550192'), '(404) 555-0192');
  assert.equal(formatPhone('4045550192'), '(404) 555-0192');
  assert.equal(formatPhone('+44 20 7946 0958'), '+44 20 7946 0958');
  assert.equal(formatPhone(null), '');
});

test('oneOf validates allowed query values and falls back safely', () => {
  const tabs = ['cases', 'stuck', 'checks'];
  assert.equal(oneOf('stuck', tabs, 'cases'), 'stuck');
  assert.equal(oneOf('invalid', tabs, 'cases'), 'cases');
  assert.equal(oneOf(null, tabs, 'cases'), 'cases');
});

test('otbUsedPercent caps at 100 and handles zero budget', () => {
  assert.equal(otbUsedPercent(0, 0, 0), 0);
  assert.equal(otbUsedPercent(0, 5000, 0), 100);
  assert.equal(otbUsedPercent(100_000, 40_000, 20_000), 60);
  assert.equal(otbUsedPercent(100_000, 80_000, 50_000), 100);
});

test('BOOKS_PAGES includes Cases & stuck sales tab', () => {
  assert.ok(BOOKS_PAGES.some((p) => p.href === '/admin/sales-tax/books/cases/'));
});

test('isFailedRefundCase identifies card_refund cases and PAYBACK_METHODS lists all supported methods', () => {
  assert.equal(isFailedRefundCase({ type: 'card_refund' }), true);
  assert.equal(isFailedRefundCase({ type: 'tie_out' }), false);
  assert.deepEqual(
    PAYBACK_METHODS.map((m) => m.value),
    ['check', 'cash', 'store_credit'],
  );
});

test('operations pages enforce manager role and only call allowed Medusa proxy paths', () => {
  const files = [
    'sales-tax/books/cases.astro',
    'customers/index.astro',
    'customers/[id].astro',
    'buying/open-to-buy.astro',
    'buying/invoices/import.astro',
  ];
  for (const file of files) {
    const src = readFileSync(new URL(file, ADMIN_PAGES), 'utf8');
    assert.match(src, /Astro\.locals\.admin\?\.role !== 'manager'.*status:\s*403/, `${file} must guard manager role`);
    for (const match of src.matchAll(/\/api\/admin\/medusa\/([^'"`\s?]+)/g)) {
      const staticPath = match[1].replace(/\$\{[^}]+\}/g, 'sample_id');
      assert.match(staticPath, MEDUSA_PATH, `${file} calls disallowed proxy path ${match[1]}`);
    }
  }
});

test('no admin page uses inline HTML event handlers (blocked by CSP script-src self)', () => {
  for (const url of walkAstro(ADMIN_PAGES)) {
    const src = readFileSync(url, 'utf8');
    // Strip frontmatter, <script>, and <style> blocks so JS identifiers (like `onCards =`) aren't matched as HTML attributes.
    const markup = src
      .replace(/^---[\s\S]*?\n---\s*\n/, '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    assert.doesNotMatch(markup, /<[a-z][^>]*\son[a-z]+\s*=/i, `${url.pathname} has an inline event handler blocked by CSP`);
  }
});
