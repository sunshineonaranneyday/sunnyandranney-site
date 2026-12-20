import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeWords,
  downloadName,
  newestFirst,
  nextToClose,
  exportHref,
  exportPeriod,
  liabilityDay,
  liabilityRows,
  listWords,
  monthChoices,
  money,
  periodWords,
  BOOKS_PAGES,
  differenceWords,
  figureLabel,
  journalFileHref,
  journalFileState,
  reasonWords,
  tieOutBadge,
  tieOutSummary,
  tieOutWeek,
  weekdayLabel,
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

test('a download keeps the file name Medusa gave it', () => {
  assert.equal(downloadName('attachment; filename="journal-2026-11-01-to-2026-11-30.csv"', 'journal'), 'journal-2026-11-01-to-2026-11-30.csv');
  assert.equal(downloadName(null, 'journal'), 'journal');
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
  also_closes: [],
  ...extra,
});

test('next to close is the oldest month Medusa says can close, or names the month in the way', () => {
  assert.deepEqual(nextToClose([month('2026-11'), month('2026-10'), month('2026-09', { closed: true, can_close: false })]), {
    month: '2026-10',
    title: 'October 2026',
    note: 'Once its sales tax return is filed',
  });
  const stuck = [
    month('2026-12', { over: false, can_close: false, why_not: "December 2026 isn't over yet" }),
    month('2026-11', { can_close: false, why_not: "October 2026 doesn't balance, and it would close too" }),
    month('2026-10', { balances: false, can_close: false, why_not: "October 2026 doesn't balance" }),
  ];
  assert.deepEqual(nextToClose(stuck), { month: null, title: 'Nothing can close', note: 'October 2026 doesn’t balance.' });
  assert.deepEqual(nextToClose([month('2026-12', { over: false, can_close: false, why_not: "December 2026 isn't over yet" })]).title, 'Nothing yet');
  assert.deepEqual(newestFirst([month('2026-10'), month('2026-12'), month('2026-11')]).map((m) => m.month), ['2026-12', '2026-11', '2026-10']);
});

test('the close dialog says a closed month can’t change, where late syncs go, and what closes with it', () => {
  const words = closeWords(month('2026-11', { also_closes: ['2026-10'] }), '2026-12-03T15:00:00Z');
  assert.equal(words.title, 'Close November 2026?');
  assert.equal(words.button, 'Close November');
  assert.match(words.lines[0], /through November 30, 2026\. A closed month can’t change/);
  assert.match(words.lines[1], /next open day, December 1, 2026/);
  assert.equal(words.lines[2], 'October 2026 is still open and will close with it.');
  assert.equal(words.warning, null);
  for (const line of words.lines) assert.doesNotMatch(line, /—/);
  const many = closeWords(month('2026-11', { also_closes: ['2026-08', '2026-09', '2026-10'] }), undefined);
  assert.equal(many.lines[2], 'The 3 months before it, August 2026 to October 2026, are still open and will close with it.');
  assert.equal(many.warning, null);
  assert.equal(closeWords(month('2026-11'), null).warning, 'November 2026’s sales tax return isn’t marked filed yet.');
  assert.equal(closeWords(month('2026-11'), null).lines.length, 2);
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
  // A kind Medusa adds later still shows, so the total is never short.
  const more = liabilityRows([{ type: 'layaway_deposit', accounts: 1, cents: 900 }]);
  assert.deepEqual(more.map((r) => [r.label, r.cents]), [['Gift cards', 0], ['Store credit', 0], ['Special-order deposits', 0], ['Layaway deposit', 900]]);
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

test('the Books tabs include store reports, tie-out, and cases & stuck sales', () => {
  assert.deepEqual(BOOKS_PAGES.map((p) => p.label), ['Journal export', 'Store reports', 'Tie-out', 'Cases & stuck sales', 'Liabilities', 'Close a month']);
  assert.equal(BOOKS_PAGES[1].href, '/admin/sales-tax/books/reports/');
  assert.equal(BOOKS_PAGES[2].href, '/admin/sales-tax/books/tie-out/');
  assert.equal(BOOKS_PAGES[3].href, '/admin/sales-tax/books/cases/');
});

test('a tie-out day reads as matching, explained or off, by how much', () => {
  assert.deepEqual(tieOutBadge({ status: 'matched', off_cents: 0 }), { label: 'Matches', tone: 'approved' });
  assert.deepEqual(tieOutBadge({ status: 'explained', off_cents: -2899 }), { label: 'Explained, $28.99', tone: 'pending' });
  assert.deepEqual(tieOutBadge({ status: 'off', off_cents: -1078 }), { label: 'Off by $10.78', tone: 'alert' });
  assert.equal(weekdayLabel('2026-12-14'), 'Mon, Dec 14');
});

test('each figure and difference has a name a bookkeeper reads', () => {
  assert.equal(figureLabel('net_sales'), 'Net sales');
  assert.equal(figureLabel('tax'), 'Tax');
  assert.equal(figureLabel('tender:card'), 'Card payments');
  assert.equal(figureLabel('tender:gift_card'), 'Gift card payments');
  assert.equal(figureLabel('tender:venmo'), 'Venmo payments');
  assert.equal(
    differenceWords({ what: 'tender:cash', ours: 0, theirs: 1078, off_cents: -1078 }),
    'Cash: $0.00 here, $10.78 on the old register’s report',
  );
  assert.equal(differenceWords({ what: 'net_sales', ours: -4500, theirs: -1601, off_cents: -2899 }), 'Net sales: −$45.00 here, −$16.01 on the old register’s report');
});

test('known reasons are said, never hidden', () => {
  assert.equal(reasonWords({ kind: 'gifts', cents: 100 }), 'Includes $1.00 of gifts sold as products, which the old register’s report counts as sales.');
  assert.equal(
    reasonWords({ kind: 'added_later', receipt_number: '#7002', counted_on: '2026-12-13', cents: 2899, tax_cents: 225 }),
    'Order #7002 had $28.99 added later, with $2.25 tax. It counts here on Dec 13, the night the import first saw it, so the old register’s report can have it a day earlier.',
  );
});

test('the week sums up, with the latest check', () => {
  const day = (status, checked_at, caseStatus = null) => ({ status, checked_at, case: caseStatus ? { id: 'c', status: caseStatus } : null });
  assert.deepEqual(
    tieOutSummary([
      day('off', '2026-12-15T08:00:00.000Z', 'open'),
      day('explained', '2026-12-15T08:00:00.000Z', 'open'),
      day('matched', '2026-12-14T08:00:00.000Z', 'resolved'),
      day('matched', '2026-12-13T08:00:00.000Z'),
    ]),
    { matched: 2, explained: 1, off: 1, openCases: 2, checkedAt: '2026-12-15T08:00:00.000Z' },
  );
  assert.deepEqual(tieOutSummary([]), { matched: 0, explained: 0, off: 0, openCases: 0, checkedAt: null });
});

test('each morning’s file downloads through the admin, and says whether it can still change', () => {
  assert.equal(journalFileHref('2026-12-14', 'csv'), '/api/admin/medusa/reports/journal-files/2026-12-14/?format=csv');
  const file = { day: '2026-12-14', status: 'ready', lines: 4, debit_cents: 7388, credit_cents: 7388, closed: false, reason: null, built_at: '' };
  assert.equal(journalFileState(file).label, 'Open');
  assert.deepEqual(journalFileState({ ...file, closed: true }), { label: 'Closed', tone: '', note: 'This file won’t change.' });
  assert.deepEqual(journalFileState({ ...file, status: 'refused', reason: 'Debits and credits differ by $1.25' }), {
    label: 'Doesn’t balance',
    tone: 'alert',
    note: 'Debits and credits differ by $1.25.',
  });
});

test('the tie-out’s words leave out the old register’s name', () => {
  const words = [
    reasonWords({ kind: 'gifts', cents: 100 }),
    reasonWords({ kind: 'added_later', receipt_number: '#1', counted_on: '2026-12-13', cents: 1, tax_cents: 0 }),
    differenceWords({ what: 'tender:other', ours: 0, theirs: 1, off_cents: -1 }),
  ].join(' ');
  assert.doesNotMatch(words, /Shopify/);
});

test('a kind of reason the page doesn’t know yet is left out, never printed half-filled', () => {
  assert.equal(reasonWords({ kind: 'refund_moved', cents: 5 }), null);
});

test('the week is the 7 days before today, newest first, whatever Medusa sends', () => {
  const day = (d) => ({ day: d, status: 'matched', checked_at: '', case: null });
  const sent = ['2026-12-10', '2026-12-14', '2026-12-07', '2026-12-15', '2026-12-08', '2026-12-01'].map(day);
  assert.deepEqual(tieOutWeek(sent, '2026-12-15').map((d) => d.day), ['2026-12-14', '2026-12-10', '2026-12-08']);
  assert.deepEqual(tieOutWeek([], '2026-12-15'), []);
});
