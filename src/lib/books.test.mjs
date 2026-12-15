import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closePlans,
  closeWords,
  exportHref,
  exportPeriod,
  liabilityDay,
  liabilityRows,
  listWords,
  monthChoices,
  money,
  periodWords,
} from './books.ts';

const TODAY = '2026-12-14';
const q = (search) => new URLSearchParams(search);

test('the journal export defaults to last month, and takes a month or any dates', () => {
  assert.deepEqual(exportPeriod(q(''), TODAY), { ok: true, by: 'month', month: '2026-11', from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(exportPeriod(q('month=2026-02'), TODAY), { ok: true, by: 'month', month: '2026-02', from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(exportPeriod(q('month=2026-13'), TODAY).month, '2026-11');
  assert.deepEqual(exportPeriod(q('from=2026-11-03&to=2026-11-20'), TODAY), { ok: true, by: 'dates', month: null, from: '2026-11-03', to: '2026-11-20' });
  assert.deepEqual(exportPeriod(q('by=dates'), TODAY), { ok: true, by: 'dates', month: null, from: '2026-11-01', to: '2026-11-30' });
  // January rolls back to last December.
  assert.equal(exportPeriod(q(''), '2027-01-02').month, '2026-12');
});

test('the journal export refuses dates it can’t send, in plain words', () => {
  assert.equal(exportPeriod(q('by=dates&from=2026-11-01'), TODAY).problem, 'Pick a first and a last day.');
  assert.equal(exportPeriod(q('from=2026-11-31&to=2026-12-01'), TODAY).problem, 'Pick a first and a last day.');
  assert.equal(exportPeriod(q('from=2026-11-20&to=2026-11-03'), TODAY).problem, 'The first day has to come before the last.');
  assert.equal(exportPeriod(q('from=2025-01-01&to=2026-11-30'), TODAY).problem, 'Pick 400 days or fewer.');
});

test('periods read as a month or as dates', () => {
  assert.equal(periodWords('2026-11-01', '2026-11-30'), 'November 2026');
  assert.equal(periodWords('2026-11-03', '2026-11-20'), 'Nov 3 to Nov 20, 2026');
  assert.equal(periodWords('2025-12-15', '2026-01-15'), 'December 15, 2025 to January 15, 2026');
});

test('the download goes through the admin’s own line to Medusa', () => {
  assert.equal(exportHref('2026-11-01', '2026-11-30', 'csv'), '/api/admin/medusa/reports/journal-export/?from=2026-11-01&to=2026-11-30&format=csv');
});

test('the month picker lists this month so far, then the 12 before it', () => {
  const choices = monthChoices(TODAY);
  assert.equal(choices.length, 13);
  assert.deepEqual(choices[0], { month: '2026-12', label: 'December 2026, so far' });
  assert.deepEqual(choices[1], { month: '2026-11', label: 'November 2026' });
  assert.deepEqual(choices[12], { month: '2025-12', label: 'December 2025' });
});

const month = (m, extra = {}) => ({
  month: m,
  from: `${m}-01`,
  to: `${m}-30`,
  entries: 1,
  debit_cents: 100,
  credit_cents: 100,
  balances: true,
  over: true,
  closed: false,
  closed_by: null,
  closed_at: null,
  can_close: true,
  why_not: null,
  ...extra,
});

test('closing a month closes the open months before it, and one that doesn’t balance blocks those after', () => {
  const plans = closePlans([
    month('2026-12', { over: false }),
    month('2026-11'),
    month('2026-10', { balances: false, debit_cents: 225, credit_cents: 100 }),
    month('2026-09'),
    month('2026-08', { closed: true }),
  ]);
  assert.deepEqual(plans.get('2026-08'), { month: '2026-08', canClose: false, alsoCloses: [], blocked: null });
  assert.deepEqual(plans.get('2026-09'), { month: '2026-09', canClose: true, alsoCloses: [], blocked: null });
  assert.equal(plans.get('2026-10').blocked, 'October 2026 doesn’t balance, so it can’t be closed.');
  assert.deepEqual(plans.get('2026-11'), {
    month: '2026-11',
    canClose: false,
    alsoCloses: ['September 2026', 'October 2026'],
    blocked: 'October 2026 doesn’t balance, and it would close too.',
  });
  assert.equal(plans.get('2026-12').blocked, 'December 2026 isn’t over yet.');
});

test('the close dialog says a closed month can’t change and where late syncs go', () => {
  const nov = month('2026-11');
  const words = closeWords(nov, { month: '2026-11', canClose: true, alsoCloses: ['October 2026'], blocked: null });
  assert.equal(words.title, 'Close November 2026?');
  assert.equal(words.button, 'Close November');
  assert.match(words.lines[0], /through November 30, 2026\. A closed month can’t change/);
  assert.match(words.lines[1], /next open day, December 1, 2026/);
  assert.equal(words.lines[2], 'October 2026 is still open and will close with it.');
  for (const line of words.lines) assert.doesNotMatch(line, /—/);
  const many = closeWords(nov, { month: '2026-11', canClose: true, alsoCloses: ['August 2026', 'September 2026', 'October 2026'], blocked: null });
  assert.equal(many.lines[2], 'The 3 months before it, August 2026 to October 2026, are still open and will close with it.');
});

test('lists read the way a person says them', () => {
  assert.equal(listWords(['A']), 'A');
  assert.equal(listWords(['A', 'B']), 'A and B');
  assert.equal(listWords(['A', 'B', 'C']), 'A, B and C');
});

test('liabilities always show gift cards, store credit and deposits, in that order', () => {
  const rows = liabilityRows([
    { type: 'store_credit', accounts: 2, cents: 4500 },
    { type: 'gift_card', accounts: 10, cents: 125000 },
  ]);
  assert.deepEqual(rows.map((r) => [r.label, r.cents]), [['Gift cards', 125000], ['Store credit', 4500], ['Special-order deposits', 0]]);
  assert.equal(money(125000), '$1,250.00');
  assert.equal(money(-50), '−$0.50');
});

test('the liabilities day is today or earlier', () => {
  assert.deepEqual(liabilityDay(q(''), TODAY), { on: null, problem: null });
  assert.deepEqual(liabilityDay(q('on=2026-12-14'), TODAY), { on: null, problem: null });
  assert.deepEqual(liabilityDay(q('on=2026-10-31'), TODAY), { on: '2026-10-31', problem: null });
  assert.equal(liabilityDay(q('on=2026-12-20'), TODAY).problem, 'Pick today or a day before it.');
  assert.equal(liabilityDay(q('on=nope'), TODAY).problem, 'Pick a day.');
});
