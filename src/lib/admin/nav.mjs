/**
 * The admin's navigation: which pages each role sees, in what order, and how
 * tall the desktop sidebar is. AdminBase draws the sidebar from it, on every
 * screen, nav-status.mjs puts the work waiting on its links, and nav.test.mjs
 * holds these rules as pages are added:
 *
 *  1. Today comes first, with no heading. It's home and the list of what needs
 *     you, like Stripe's Home and Linear's Inbox.
 *  2. Manager navigation follows the store's retail workflow: Today and Reports
 *     first, then Inventory, Purchasing, Customers, Team, and Finance
 *     (RETAIL_HUB_ORDER). Non-manager views (such as the store tablet) order by
 *     daily cadence. The order never changes by itself, so it can be learned
 *     (NN/g: reordering on its own "break[s] users' ability to build spatial memory").
 *  3. A setting lives under the page it sets, as in Lightspeed (Sell > Settings)
 *     and Toast (setup "shouldn't need to be accessed on a regular basis"), not
 *     pinned at the foot: Gusto's connection is under Payroll.
 *  4. Work waiting shows on the link where it's done (nav-status.mjs), instead
 *     of on a bell or only on the home page as Gusto and Stripe do.
 *  5. No more than two levels (Apple, GitLab), and every link on one screen
 *     (SIDEBAR.budget).
 *  6. One menu on every screen. On a phone or an upright iPad the same sidebar
 *     slides in from a menu button in the top bar, as Shopify's Polaris Frame
 *     does for web admins on small screens, so the pages sit in the same order
 *     under the same headings everywhere. The button carries a dot while work
 *     waits on a page in it (rule 4), so the closed menu never hides it.
 */

import { EMAIL_HOST } from '../admin-host.mjs';

/** @typedef {'manager' | 'kiosk' | 'email'} NavRole */

/**
 * How often the store does each job, from its own rhythm on 2026-11-16: shifts
 * and the clock every day (the clock primarily on the store tablet), inventory
 * and deliveries daily/as trucks arrive, the email every Tuesday, payroll every
 * other Friday, sales tax by the 20th, and setup/archive tasks rarely.
 */
export const CADENCE = /** @type {const} */ (['daily', 'deliveries', 'weekly', 'biweekly', 'monthly', 'rarely']);

/** Retail-first domain hub order for managers on admin.sunnyandranney.com. */
export const RETAIL_HUB_ORDER = /** @type {const} */ (['Inventory', 'Purchasing', 'Customers', 'Team', 'Finance']);

/**
 * @typedef {object} NavLink
 * @property {string} href
 * @property {string} label
 * @property {string} [icon] A key of ICONS. Every page has one; a sub-page has none and lines up under its page's label.
 * @property {typeof CADENCE[number]} [cadence] How often it's used; every page in a section has one.
 * @property {NavLink[]} [children] Pages under this one, listed beneath it while you're in it.
 * @property {boolean} [group] A domain hub: its row opens and closes its children instead of linking to a page.
 * @property {NavLink[]} [found] Pages opened from a button on this one. ⌘K finds them; the sidebar has no row for them.
 */

/** @typedef {{ heading: string, links: NavLink[] }} NavSection An empty heading draws none. */
/** @typedef {{ sections: NavSection[] }} Nav */

/**
 * Feather line icons (MIT), drawn inline so the page needs no image requests.
 * @type {Record<string, string>}
 */
export const ICONS = {
  today: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  reports: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  team: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  schedule: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  hours: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  staff: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  buying: '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  receive: '<line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  vendors: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  email: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
  finance: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  payroll: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  books: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  tax: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>',
  giving: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
  customers: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  signout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  rail: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/>',
  chevron: '<polyline points="9 18 15 12 9 6"/>',
};

/**
 * Who the sidebar is drawn for at this address. Only the weekly email opens on
 * the email address, for anyone (inScope in admin-host.mjs), so everyone there
 * gets the email-only view; a sidebar never lists a page its address won't open.
 * @param {{ role?: NavRole, owner?: boolean } | undefined} who
 * @param {string} host lower case
 * @returns {{ role?: NavRole, owner: boolean }}
 */
export function viewFor(who, host) {
  if (!who?.role) return { role: undefined, owner: false };
  return host === EMAIL_HOST ? { role: 'email', owner: false } : { role: who.role, owner: Boolean(who.owner) };
}

/**
 * The pages a signed-in person sees. Managers get the whole admin, the owner
 * also gets Gusto's connection under Payroll, the store tablet gets the clock
 * and schedule, and an email-only login gets the weekly email alone.
 * @param {{ role?: NavRole, owner?: boolean }} who
 * @returns {Nav}
 */
export function navFor({ role, owner }) {
  if (role === 'kiosk') {
    return {
      sections: [
        {
          heading: 'Store',
          links: [
            { href: '/admin/clock/', label: 'Time clock', icon: 'clock', cadence: 'daily' },
            { href: '/admin/schedule/', label: 'Schedule', icon: 'schedule', cadence: 'daily' },
          ],
        },
      ],
    };
  }
  if (role === 'email') {
    return {
      sections: [{ heading: '', links: [{ href: '/admin/email/', label: 'Weekly email', icon: 'email', cadence: 'weekly' }] }],
    };
  }
  if (role !== 'manager') return { sections: [] };
  return {
    sections: [
      {
        heading: '',
        links: [
          {
            href: '/admin/',
            label: 'Today',
            icon: 'today',
            cadence: 'daily',
            // Website search log opens from Today and ⌘K without cluttering the top of the rail.
            found: [{ href: '/admin/search/', label: 'Site search' }],
          },
          {
            href: '/admin/sales-tax/books/reports/',
            label: 'Reports',
            icon: 'reports',
            cadence: 'daily',
          },
        ],
      },
      {
        heading: '',
        links: [
          {
            href: '/admin/buying/products/',
            label: 'Inventory',
            icon: 'receive',
            cadence: 'daily',
            group: true,
            children: [
              { href: '/admin/buying/products/', label: 'Products' },
              { href: '/admin/receiving/transfers/', label: 'Transfers' },
              { href: '/admin/receiving/counts/', label: 'Cycle counts' },
              { href: '/admin/buying/to-buy/', label: 'What to buy' },
            ],
          },
          {
            href: '/admin/buying/',
            label: 'Purchasing',
            icon: 'buying',
            cadence: 'deliveries',
            group: true,
            children: [
              {
                href: '/admin/buying/',
                label: 'Purchase orders',
                found: [
                  { href: '/admin/buying/open-to-buy/', label: 'Open-to-buy' },
                  { href: '/admin/buying/costs/', label: 'Costs to match' },
                  { href: '/admin/buying/invoices/import/', label: 'Import invoice' },
                  { href: '/admin/receiving/store-buy/', label: 'Bought at a store' },
                ],
              },
              {
                href: '/admin/receiving/',
                label: 'Deliveries',
                found: [
                  { href: '/admin/receiving/vendor-returns/', label: 'Vendor returns' },
                  { href: '/admin/receiving/claims/', label: 'Freight claims' },
                  { href: '/admin/receiving/printers/', label: 'Label printers' },
                ],
              },
              { href: '/admin/buying/order-emails/', label: 'Order emails' },
              { href: '/admin/vendors/', label: 'Vendors' },
            ],
          },
          {
            href: '/admin/customers/',
            label: 'Customers',
            icon: 'customers',
            cadence: 'weekly',
            group: true,
            children: [
              { href: '/admin/customers/', label: 'Directory' },
              {
                href: '/admin/receiving/pickups/',
                label: 'Customer pickups',
                found: [{ href: '/admin/receiving/sold-furniture/', label: 'Sold furniture' }],
              },
              { href: '/admin/store-hours/', label: 'Store hours' },
              { href: '/admin/email/', label: 'Weekly email' },
              { href: '/admin/donations/', label: 'Donations' },
            ],
          },
          {
            href: '/admin/schedule/',
            label: 'Team',
            icon: 'team',
            cadence: 'daily',
            group: true,
            children: [
              { href: '/admin/schedule/', label: 'Schedule' },
              { href: '/admin/hours/', label: 'Hours', found: [{ href: '/admin/hours/history/', label: 'Gusto history' }] },
              { href: '/admin/clock/', label: 'Time clock' },
              { href: '/admin/staff/', label: 'Staff' },
            ],
          },
          {
            href: '/admin/sales-tax/books/',
            label: 'Finance',
            icon: 'finance',
            cadence: 'biweekly',
            group: true,
            children: [
              {
                href: '/admin/sales-tax/books/',
                label: 'Books',
                found: [
                  { href: '/admin/sales-tax/books/tie-out/', label: 'Daily tie-out' },
                  { href: '/admin/sales-tax/books/cases/', label: 'Cases & stuck sales' },
                  { href: '/admin/sales-tax/books/liabilities/', label: 'Liabilities' },
                  { href: '/admin/sales-tax/books/close/', label: 'Close a month' },
                ],
              },
              { href: '/admin/payroll/', label: 'Payroll' },
              ...(owner ? [{ href: '/admin/payroll/gusto/', label: 'Gusto connection' }] : []),
              { href: '/admin/sales-tax/', label: 'Sales tax' },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * Every navigable page link in sidebar order: standalone top-level links and
 * the child pages inside expandable domain hubs (never duplicating a group's
 * own default href).
 * @param {Nav} nav
 * @returns {NavLink[]}
 */
export function allLinks(nav) {
  return nav.sections.flatMap((section) =>
    section.links.flatMap((link) => (link.group && link.children ? link.children : [link, ...(link.children ?? [])])),
  );
}

/**
 * The link for the page at this path: the longest href (or `found` href) it
 * starts with, so /admin/buying/products/ lights up Products inside Inventory,
 * /admin/receiving/sold-furniture/ lights up Customer pickups inside Customers,
 * and /admin/buying/po_123 lights up Purchase orders inside Purchasing.
 * @param {string} path
 * @param {NavLink[]} links
 * @returns {string | undefined}
 */
export function currentHref(path, links) {
  let bestHref;
  let bestLen = -1;
  for (const link of links) {
    if (link.href === '/admin/') {
      if ((path === '/admin/' || path === '/admin') && link.href.length > bestLen) {
        bestHref = link.href;
        bestLen = link.href.length;
      }
    } else if (path.startsWith(link.href) && link.href.length > bestLen) {
      bestHref = link.href;
      bestLen = link.href.length;
    }
    for (const found of link.found ?? []) {
      if (path.startsWith(found.href) && found.href.length > bestLen) {
        bestHref = link.href;
        bestLen = found.href.length;
      }
    }
  }
  return bestHref;
}

/**
 * Desktop sidebar sizes in CSS px. With only 7 top-level destinations, every row
 * gets generous 38px breathing room and still fits a 13-inch laptop easily even
 * with the largest hub expanded (<= 700px).
 */
export const SIDEBAR = {
  /** Top-level row height with a mouse: spacious and scannable (Stripe / Linear density). */
  row: 38,
  /** Sub-item row height inside an open domain group. */
  childRow: 32,
  /**
   * One link on a touch screen (the phone's slide-in menu, an iPad in
   * landscape), Apple's minimum target.
   */
  touchRow: 44,
  /** A section label when shown (kiosk). */
  heading: 16,
  /** Space between top-level groups. */
  gap: 12,
  /** Everything that isn't the link list (padding, logo, search, footer). */
  frame: 156,
  /**
   * The shortest window every link must fit in, with no scrollbar (13-inch MacBook Air).
   */
  budget: 700,
};

/**
 * Height the desktop sidebar needs, with its longest hub expanded.
 * @param {Nav} nav
 * @returns {number}
 */
export function sidebarHeight(nav) {
  const { sections } = nav;
  if (sections.length === 0) return SIDEBAR.frame;
  const rows = sections.reduce((sum, section) => sum + section.links.length, 0);
  const mostChildren = Math.max(0, ...sections.flatMap((section) => section.links.map((link) => link.children?.length ?? 0)));
  const headings = sections.filter((section) => section.heading).length;
  return (
    SIDEBAR.frame +
    rows * SIDEBAR.row +
    mostChildren * SIDEBAR.childRow +
    headings * SIDEBAR.heading +
    (sections.length - 1) * SIDEBAR.gap
  );
}
