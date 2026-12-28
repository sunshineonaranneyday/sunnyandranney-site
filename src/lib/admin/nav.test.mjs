import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import * as navModule from './nav.mjs';
import { CADENCE, ICONS, RETAIL_HUB_ORDER, SIDEBAR, allLinks, currentHref, navFor, sidebarHeight } from './nav.mjs';

const PAGES = new URL('../../pages/', import.meta.url);
const LAYOUT = readFileSync(new URL('../../layouts/AdminBase.astro', import.meta.url), 'utf8');

/** Every page file under src/pages/admin, as the path it serves ([id] becomes x). */
function adminRoutes(dir = new URL('admin/', PAGES), base = '/admin/') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return adminRoutes(new URL(`${entry.name}/`, dir), `${base}${entry.name.replace(/\[.*\]/, 'x')}/`);
    if (!entry.name.endsWith('.astro')) return [];
    const source = readFileSync(new URL(entry.name, dir), 'utf8');
    const name = entry.name.replace(/\.astro$/, '').replace(/\[.*\]/, 'x');
    return [{ route: name === 'index' ? base : `${base}${name}/`, redirect: source.includes('Astro.redirect(') && !source.includes('<AdminBase') }];
  });
}

const PEOPLE = {
  owner: { role: 'manager', owner: true },
  manager: { role: 'manager', owner: false },
  'store tablet': { role: 'kiosk', owner: false },
  'email-only login': { role: 'email', owner: false },
};

for (const [who, signIn] of Object.entries(PEOPLE)) {
  const nav = navFor(signIn);
  const links = allLinks(nav);

  test(`${who}: every link fits the sidebar on one screen, sub-pages open`, () => {
    const height = sidebarHeight(nav);
    assert.ok(
      height <= SIDEBAR.budget,
      `the ${who}'s sidebar needs ${height}px, over the ${SIDEBAR.budget}px budget. Put the new page under the page it belongs to, or merge a section.`,
    );
  });

  test(`${who}: every page has its own icon, and a sub-page none, lined up under its page's label`, () => {
    const pages = nav.sections.flatMap((section) => section.links);
    for (const page of pages) assert.ok(ICONS[page.icon], `${page.label} uses "${page.icon}", which isn't an icon`);
    const icons = pages.map((page) => page.icon);
    assert.deepEqual(icons, [...new Set(icons)], `two of the ${who}'s pages share an icon`);
    for (const page of pages) for (const child of page.children ?? []) assert.equal(child.icon, undefined, `${child.label} has an icon`);
  });

  test(`${who}: no page is listed twice`, () => {
    const hrefs = links.map((link) => link.href);
    assert.deepEqual(hrefs, [...new Set(hrefs)]);
  });

  test(`${who}: every link goes to a page that exists`, () => {
    for (const { href } of links) {
      const file = href.replace(/^\//, '').replace(/\/$/, '');
      assert.ok(existsSync(new URL(`${file}.astro`, PAGES)) || existsSync(new URL(`${file}/index.astro`, PAGES)), `${href} has no page`);
    }
  });

  test(`${who}: sections follow the documented order and every page declares a valid cadence`, () => {
    const rank = (link) => CADENCE.indexOf(link.cadence);
    for (const section of nav.sections) {
      for (const link of section.links) assert.ok(rank(link) >= 0, `${link.label} doesn't say how often it's used`);
    }
    if (signIn.role === 'manager') {
      const hubs = nav.sections[1].links.map((l) => l.label);
      assert.deepEqual(hubs, [...RETAIL_HUB_ORDER], 'manager domain hubs follow the retail-first order');
    } else {
      for (const section of nav.sections) {
        const ranks = section.links.map(rank);
        assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `${section.heading || 'The top'} isn't in order of use`);
      }
    }
  });

  test(`${who}: no more than two levels, and every page is in a section, none pinned apart`, () => {
    assert.deepEqual(Object.keys(nav), ['sections']);
    for (const link of links) for (const child of link.children ?? []) assert.equal(child.children, undefined, `${child.label} has sub-pages`);
  });
}

test('every admin page lights up a link in the manager’s navigation', () => {
  const links = allLinks(navFor(PEOPLE.owner));
  for (const { route, redirect } of adminRoutes()) {
    if (!redirect) assert.ok(currentHref(route, links), `${route} has no link, so nothing in the sidebar shows where you are`);
  }
});

test('the layout sizes the sidebar from SIDEBAR, so the height model holds', () => {
  for (const name of ['--row', '--heading', '--section-gap', '--touch-row']) {
    assert.ok(LAYOUT.includes(`${name}:\${`), `the layout doesn't set ${name} from SIDEBAR`);
    assert.ok(LAYOUT.includes(`var(${name})`), `the layout's CSS doesn't use ${name}`);
  }
});

test('a phone gets the same sidebar, slid in from the menu button, not a second list of its own', () => {
  assert.equal(navModule.phoneNav, undefined, 'nav.mjs still builds a separate phone list');
  for (const gone of ['tabbar', 'tab-more', 'more-sheet']) assert.ok(!LAYOUT.includes(gone), `the layout still draws the ${gone}`);
  // The button opens the panel that holds the sidebar's pages and the signed-in row.
  assert.match(LAYOUT, /<button type="button" class="menu-button" aria-controls="side-menu" aria-expanded="false"/);
  assert.match(LAYOUT, /<div class="side-menu" id="side-menu">\s*\{\s*sections\.length > 0 && \(\s*<nav class="side-nav"/);
  // Beside the page on a wide screen, the panel draws no box of its own.
  assert.match(LAYOUT, /@media \(min-width: 1024px\) \{[\s\S]*?\.side-menu \{ display: contents; \}/);
  // An open accordion inside the closed mobile menu must inherit visibility:hidden so its links stay unfocusable.
  assert.match(LAYOUT, /\.side-group\.is-open \.side-children-wrap \{[^}]*visibility:\s*inherit;/);
  assert.doesNotMatch(LAYOUT, /\.side-group\.is-open \.side-children-wrap \{[^}]*visibility:\s*visible;/);
});

test('the closed menu never hides work waiting: the button says so and shows a dot', () => {
  assert.match(LAYOUT, /const waiting = Object\.values\(marks\);/);
  assert.match(LAYOUT, /aria-label=\{menuMark \? 'Menu, has work waiting' : 'Menu'\}/);
  assert.match(LAYOUT, /\{menuMark && <span class="menu-mark" data-tone=\{menuMark\} aria-hidden="true" \/>\}/);
});

test('every group opens on any of its child pages', () => {
  const nav = navFor(PEOPLE.owner);
  const links = allLinks(nav);
  for (const section of nav.sections) {
    for (const link of section.links) {
      if (!link.group) continue;
      assert.ok((link.children?.length ?? 0) > 0, `${link.label} is a group with no children`);
      for (const child of link.children ?? []) {
        assert.equal(currentHref(child.href, links), child.href, `${child.label} doesn't match its own href`);
      }
    }
  }
});

test('a page opened from a button is under its page, so that page lights up, and ⌘K finds it', () => {
  const links = allLinks(navFor(PEOPLE.owner));
  const found = links.flatMap((link) => (link.found ?? []).map((page) => ({ page, link })));
  assert.deepEqual(
    found.map(({ page }) => page.label),
    [
      'Site search',
      'Open-to-buy',
      'Costs to match',
      'Import invoice',
      'Bought at a store',
      'Vendor returns',
      'Freight claims',
      'Label printers',
      'Sold furniture',
      'Gusto history',
      'Daily tie-out',
      'Cases & stuck sales',
      'Liabilities',
      'Close a month',
    ],
  );
  for (const { page, link } of found) assert.equal(currentHref(page.href, links), link.href);
  assert.match(LAYOUT, /data-found=\{child\.found && JSON\.stringify\(child\.found\)\}/);
  assert.match(LAYOUT, /data-found=\{link\.found && JSON\.stringify\(link\.found\)\}/);
});

test('manager rail has 7 retail-first hubs with spacious 38px rows and stays well within budget', () => {
  const nav = navFor(PEOPLE.owner);
  const topLevel = nav.sections.flatMap((s) => s.links);
  assert.deepEqual(
    topLevel.map((l) => l.label),
    ['Today', 'Reports', 'Inventory', 'Purchasing', 'Customers', 'Team', 'Finance'],
  );
  assert.equal(SIDEBAR.row, 38);
  assert.equal(currentHref('/admin/buying/products/prod_123/', allLinks(nav)), '/admin/buying/products/');
  assert.equal(currentHref('/admin/customers/cus_123/', allLinks(nav)), '/admin/customers/');
  assert.equal(currentHref('/admin/receiving/pickups/', allLinks(nav)), '/admin/receiving/pickups/');
  assert.equal(currentHref('/admin/receiving/sold-furniture/', allLinks(nav)), '/admin/receiving/pickups/');
  assert.equal(currentHref('/admin/receiving/store-buy/', allLinks(nav)), '/admin/buying/');
  assert.ok(sidebarHeight(nav) <= SIDEBAR.budget);
});

test('the old flat sidebar fails the budget, which is how it grew a scrollbar', () => {
  const nav = navFor(PEOPLE.owner);
  const flat = { ...nav, sections: [{ heading: '', links: allLinks(nav).map((l) => ({ ...l, children: undefined })) }] };
  assert.ok(sidebarHeight(flat) > SIDEBAR.budget);
});

test('the current page is the deepest link the path starts with', () => {
  const links = allLinks(navFor(PEOPLE.owner));
  assert.equal(currentHref('/admin/', links), '/admin/');
  assert.equal(currentHref('/admin', links), '/admin/');
  assert.equal(currentHref('/admin/search/', links), '/admin/');
  assert.equal(currentHref('/admin/buying/', links), '/admin/buying/');
  assert.equal(currentHref('/admin/buying/po_123', links), '/admin/buying/');
  assert.equal(currentHref('/admin/buying/products/', links), '/admin/buying/products/');
  assert.equal(currentHref('/admin/buying/costs/', links), '/admin/buying/');
  assert.equal(currentHref('/admin/receiving/pickups/', links), '/admin/receiving/pickups/');
  assert.equal(currentHref('/admin/receiving/printers/', links), '/admin/receiving/');
  assert.equal(currentHref('/admin/sales-tax/books/reports/', links), '/admin/sales-tax/books/reports/');
  assert.equal(currentHref('/admin/sales-tax/books/cases/', links), '/admin/sales-tax/books/');
  assert.equal(currentHref('/admin/hours/send', links), '/admin/hours/');
  assert.equal(currentHref('/admin/hours/history/', links), '/admin/hours/');
  assert.equal(currentHref('/admin/payroll/', links), '/admin/payroll/');
  assert.equal(currentHref('/admin/payroll/gusto/', links), '/admin/payroll/gusto/');
  assert.equal(currentHref('/admin/staff/abc', links), '/admin/staff/');
  assert.equal(currentHref('/admin/nowhere/', links), undefined);
});

test('Today and Reports sit first, with no heading: daily command and store pulse', () => {
  const [top] = navFor(PEOPLE.manager).sections;
  assert.equal(top.heading, '');
  assert.deepEqual(top.links.map((link) => link.href), ['/admin/', '/admin/sales-tax/books/reports/']);
});

test('Gusto’s connection lives inside Finance for the owner alone, never pinned to the foot', () => {
  const hasGusto = (signIn) => allLinks(navFor(signIn)).some((link) => link.href === '/admin/payroll/gusto/');
  assert.equal(hasGusto(PEOPLE.owner), true);
  assert.equal(hasGusto(PEOPLE.manager), false);
  assert.ok(!LAYOUT.includes('settingsLink'), 'the layout still draws a pinned settings link');
  // The old address still lands there, for bookmarks and Gusto's sign-in coming back.
  assert.match(readFileSync(new URL('admin/gusto.astro', PAGES), 'utf8'), /Astro\.redirect\(`\/admin\/payroll\/gusto\/\$\{Astro\.url\.search\}`, 301\)/);
});

test('search lists a page by its label, never with the work waiting beside it', () => {
  const shell = readFileSync(new URL('./shell.ts', import.meta.url), 'utf8');
  assert.match(shell, /querySelector\("\.side-label"\)/);
  assert.equal((LAYOUT.match(/class="side-label"/g) ?? []).length, 2, 'the sidebar page and sub-page rows each wrap their label');
});

test('an email-only login sees the weekly email and nothing else', () => {
  assert.deepEqual(allLinks(navFor(PEOPLE['email-only login'])).map((link) => link.href), ['/admin/email/']);
});

test('someone without a role gets no navigation', () => {
  assert.equal(allLinks(navFor({})).length, 0);
});
