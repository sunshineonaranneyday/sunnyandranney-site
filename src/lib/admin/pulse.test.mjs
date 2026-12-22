import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  computeSalesDelta,
  dedupeByHref,
  drawersSummary,
  formatNiceRange,
  givingCountLabel,
  marginSummary,
  normalizeSalesReport,
  normalizeSeries,
  opsInboxSummary,
  plural,
  rangeForPreset,
  todayInStore,
} from './pulse.ts';

test('preset date ranges resolve accurately across month and year boundaries', () => {
  assert.deepEqual(rangeForPreset('today', '2026-12-16'), {
    from: '2026-12-16',
    to: '2026-12-16',
    label: 'Today',
    isPartial: true,
    comparisonLabel: null,
  });
  assert.deepEqual(rangeForPreset('yesterday', '2026-03-01'), {
    from: '2026-02-28',
    to: '2026-02-28',
    label: 'Yesterday',
    isPartial: false,
    comparisonLabel: 'vs prior day',
  });
  assert.deepEqual(rangeForPreset('7d', '2026-12-16'), {
    from: '2026-12-10',
    to: '2026-12-16',
    label: 'Last 7 days',
    isPartial: false,
    comparisonLabel: 'vs prior 7 days',
  });
  assert.deepEqual(rangeForPreset('30d', '2026-12-16'), {
    from: '2026-11-17',
    to: '2026-12-16',
    label: 'Last 30 days',
    isPartial: false,
    comparisonLabel: 'vs prior 30 days',
  });
  assert.deepEqual(rangeForPreset('month', '2026-12-16'), {
    from: '2026-12-01',
    to: '2026-12-16',
    label: 'Month to date',
    isPartial: true,
    comparisonLabel: null,
  });
  // January rolls back cleanly to December of prior year.
  assert.deepEqual(rangeForPreset('last_month', '2027-01-05'), {
    from: '2026-12-01',
    to: '2026-12-31',
    label: 'Last month',
    isPartial: false,
    comparisonLabel: 'vs prior month',
  });
  // New York timezone rolls late UTC evening back to prior local day.
  assert.equal(todayInStore(new Date('2026-12-17T02:30:00Z')), '2026-12-16');
  assert.equal(formatNiceRange('2026-12-16', '2026-12-16'), 'Dec 16, 2026');
  assert.equal(formatNiceRange('2026-12-10', '2026-12-16'), 'Dec 10 to Dec 16, 2026');
  assert.equal(formatNiceRange('2025-12-20', '2026-01-04'), 'Dec 20, 2025 to Jan 4, 2026');
});

test('sales delta hides partial periods and labels completed comparisons', () => {
  const today = rangeForPreset('today', '2026-12-16');
  const yesterday = rangeForPreset('yesterday', '2026-12-16');
  const week = rangeForPreset('7d', '2026-12-16');

  assert.equal(computeSalesDelta(432200, 380400, today), null);
  assert.equal(computeSalesDelta(432200, 0, yesterday), null);
  assert.equal(computeSalesDelta(432200, -100, yesterday), null);

  const up = computeSalesDelta(432200, 380400, yesterday);
  assert.equal(up?.direction, 'up');
  assert.equal(up?.text, '↗ +13.6% vs prior day');

  const down = computeSalesDelta(300000, 400000, week);
  assert.equal(down?.direction, 'down');
  assert.equal(down?.text, '↘ -25.0% vs prior 7 days');
});

test('marginSummary warns and links to Costs to match when cost coverage is below target', () => {
  assert.deepEqual(marginSummary(0, 0, 1, 0.95), {
    text: 'No net sales yet',
    href: '/admin/sales-tax/books/reports/#margin',
    lowCoverage: false,
  });
  assert.deepEqual(marginSummary(100000, 53000, 0.96, 0.95), {
    text: '53.0% margin',
    href: '/admin/sales-tax/books/reports/#margin',
    lowCoverage: false,
  });
  assert.deepEqual(marginSummary(100000, 72000, 0.81, 0.95), {
    text: 'Cost known on 81% of sales · match costs',
    href: '/admin/buying/costs/',
    lowCoverage: true,
  });
});

test('drawersSummary reads dynamic tolerance and keeps open shifts separate from closures', () => {
  assert.deepEqual(
    drawersSummary([{ device_name: 'Register 1' }], [{ device_name: 'Register 2', over_tolerance: true }], 500),
    {
      value: '1 off',
      note: 'Register 2 outside $5 tolerance (recent closes)',
      alert: true,
    },
  );
  assert.deepEqual(
    drawersSummary([{ device_name: 'Register 1' }], [{ device_name: 'Register 2', over_tolerance: false }], 250),
    {
      value: '1 open',
      note: 'Recent closes within tolerance',
      alert: false,
    },
  );
  assert.deepEqual(drawersSummary([], [], 200), {
    value: '0 open',
    note: 'No open register shifts',
    alert: false,
  });
});

test('normalizeSeries keeps every point for 30D, draws $0 as a baseline, and flags negative days', () => {
  assert.deepEqual(normalizeSeries([]), {
    bars: [],
    ariaSummary: 'No sales recorded yet in this range.',
  });

  const thirtyDays = Array.from({ length: 30 }, (_, i) => ({
    label: `D${i + 1}`,
    net_sales_cents: i === 5 ? 0 : i === 10 ? -25000 : (i + 1) * 10000,
    orders: i === 5 ? 0 : 2,
  }));
  const { bars, ariaSummary } = normalizeSeries(thirtyDays);
  assert.equal(bars.length, 30, 'never drops days from 30-day series');
  assert.equal(bars[0].showLabel, true);
  assert.equal(bars[29].showLabel, true);
  assert.ok(bars.filter((b) => b.showLabel).length <= 10, 'thins dense X-axis labels cleanly');
  assert.equal(bars[5].isZero, true);
  assert.equal(bars[5].heightPx, 2);
  assert.equal(bars[10].isNegative, true);
  assert.ok(bars[10].heightPx >= 8);
  assert.match(ariaSummary, /30 periods/);
});

test('opsInboxSummary tailors text and link to open cases vs stuck register events', () => {
  assert.equal(opsInboxSummary(0, 0), null);
  assert.deepEqual(opsInboxSummary(0, 2), {
    title: '2 register events are waiting to sync',
    detail: 'Retry pending or failed offline register events so sales post to the ledger.',
    actionLabel: 'Review stuck sales',
    href: '/admin/sales-tax/books/cases/?tab=stuck',
  });
  assert.equal(opsInboxSummary(3, 0)?.href, '/admin/sales-tax/books/cases/');
  assert.match(opsInboxSummary(2, 1)?.title ?? '', /2 open ledger cases and 1 stuck register event/);
});

test('dedupeByHref prevents Quick Actions and nav found pages from appearing twice', () => {
  const quick = [
    { href: '/admin/buying/to-buy/', label: 'What to buy' },
    { href: '/admin/receiving/pickups/', label: 'Customer pickups' },
  ];
  const pages = [
    { href: 'https://admin.sunnyandranney.com/admin/buying/to-buy/', label: 'What to buy' },
    { href: '/admin/receiving/transfers/', label: 'Transfers' },
  ];
  assert.deepEqual(
    dedupeByHref(quick, pages).map((p) => p.label),
    ['Transfers'],
  );
});

test('Today refresh preserves and reloads the ops inbox card and settles week bar animation', () => {
  const src = readFileSync(new URL('../../pages/admin/index.astro', import.meta.url), 'utf8');
  assert.match(src, /#ops-cases-task/);
  assert.match(src, /void loadOpsInbox\(\);/);
  assert.match(src, /\.today-grid\.settled\s+\.bar-worked/);
});

test('normalizeSalesReport validates required fields, preserves cost coverage, sorts cashiers, and formats labels', () => {
  const basePayload = {
    cost_coverage_target: 0.95,
    sales: {
      orders: 6,
      gross_cents: 120000,
      discount_cents: 5000,
      discount_share: 5000 / 120000,
      returns_cents: 0,
      net_sales_cents: 115000,
      tax_cents: 8913,
      cogs_cents: 50000,
      gross_profit_cents: 65000,
      cost_coverage: 0.96,
      donations: { gifts: 2, gifts_cents: 200, round_ups: 1, round_ups_cents: 45, total_cents: 245 },
    },
    tenders: [{ type: 'card', cents: 124158 }],
    by_staff: [{ staff: 'peter', name: 'Peter Ranney', orders: 1, net_cents: 77400, discount_cents: 0 }],
    discounts: {
      by_reason: [
        { name: 'floor_model', display_name: 'Floor model', lines: 2, discount_cents: 5000 },
        { name: 'price_match', display_name: 'price_match', lines: 1, discount_cents: 1500 },
        { name: 'no reason', display_name: 'no reason', lines: 1, discount_cents: 500 },
      ],
      by_staff: [
        { name: 'peter', display_name: 'Peter Ranney', lines: 0, discount_cents: 0 },
        { name: 'alex', display_name: 'Alex', lines: 1, discount_cents: 5000 },
      ],
      by_approver: [{ name: 'none', display_name: 'No approval required', lines: 2, discount_cents: 5000 }],
    },
    margin_by_vendor: [
      { name: 'Best Home Furnishings', net_cents: 115000, costed_net_cents: 115000, cogs_cents: 50000, margin_cents: 65000, margin: 65000 / 115000 },
      { name: 'Partly Costed Co', net_cents: 40000, costed_net_cents: 25000, cogs_cents: 12000, margin_cents: 13000, margin: 13000 / 25000 },
      { name: 'Uncosted Donation', net_cents: 15000, costed_net_cents: 0, cogs_cents: 0, margin_cents: 0, margin: null },
    ],
    margin_by_category: [{ name: 'Furniture', net_cents: 115000, costed_net_cents: 115000, cogs_cents: 50000, margin_cents: 65000, margin: 65000 / 115000 }],
    giving: {
      given_cents: 345,
      round_ups: 2,
      round_ups_cents: 145,
      gifts: 2,
      gifts_cents: 200,
      reader_yes_rate: 0.5,
      by_cashier: [
        { staff_id: 'a_low', name: 'Alex', round_ups: 1, round_ups_cents: 45, gifts: 0, gifts_cents: 0 },
        { staff_id: 'b_zero', name: 'Zero', round_ups: 0, round_ups_cents: 0, gifts: 0, gifts_cents: 0 },
        { staff_id: 'z_top', name: 'Zoe', round_ups: 1, round_ups_cents: 100, gifts: 2, gifts_cents: 200 },
      ],
    },
  };

  const normalized = normalizeSalesReport(basePayload);
  assert.equal(normalized.donationsTotalCents, 245);
  assert.equal(normalized.byStaff[0].netCents, 77400);

  // Margin rows carry costedNetCents for fully costed, partly costed, and uncosted rows.
  assert.deepEqual(normalized.marginByVendor[0], {
    name: 'Best Home Furnishings',
    netCents: 115000,
    costedNetCents: 115000,
    cogsCents: 50000,
    marginCents: 65000,
    margin: 65000 / 115000,
  });
  assert.deepEqual(normalized.marginByVendor[1], {
    name: 'Partly Costed Co',
    netCents: 40000,
    costedNetCents: 25000,
    cogsCents: 12000,
    marginCents: 13000,
    margin: 13000 / 25000,
  });
  assert.deepEqual(normalized.marginByVendor[2], {
    name: 'Uncosted Donation',
    netCents: 15000,
    costedNetCents: 0,
    cogsCents: 0,
    marginCents: 0,
    margin: null,
  });

  // Discount reasons preserve Medusa labels and humanize raw fallback codes.
  assert.deepEqual(
    normalized.discounts.by_reason.map((r) => r.displayName),
    ['Floor model', 'Price match', 'No reason'],
  );
  assert.equal(normalized.discounts.by_staff.length, 1);
  assert.deepEqual(normalized.discounts.by_staff[0], { id: 'alex', displayName: 'Alex', lines: 1, discountCents: 5000 });

  // Cashiers are sorted highest totalCents first and keep gifts and roundUps separate.
  assert.deepEqual(normalized.giving.byCashier, [
    { staffId: 'z_top', name: 'Zoe', gifts: 2, roundUps: 1, totalCents: 300 },
    { staffId: 'a_low', name: 'Alex', gifts: 0, roundUps: 1, totalCents: 45 },
  ]);
  assert.equal(givingCountLabel(0, 1), '1 round-up');
  assert.equal(givingCountLabel(2, 0), '2 gifts');
  assert.equal(givingCountLabel(2, 1), '2 gifts, 1 round-up');
  assert.equal(plural(1, 'round-up'), '1 round-up');
  assert.equal(plural(2, 'round-up'), '2 round-ups');

  // Missing required fields throw loudly instead of turning into $0.00.
  assert.throws(
    () =>
      normalizeSalesReport({
        ...basePayload,
        by_staff: [{ staff: 'peter', name: 'Peter Ranney', orders: 1 }],
      }),
    /by_staff\[0\]\.net_cents/,
  );
  assert.throws(
    () =>
      normalizeSalesReport({
        ...basePayload,
        sales: { ...basePayload.sales, net_sales_cents: undefined },
      }),
    /sales\.net_sales_cents/,
  );
});
