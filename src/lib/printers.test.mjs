import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REGISTER_STEP, UNKNOWN_PRINTERS, atRegister, labelsHeading, markLabel, waitingAtRegister, downloadFile, inOrder, markAsk, labelsWords, lostWords, noOutcome, oldNews, printersUnanswered, outcomeWords, overtaken, printAction, printRows, printedLine, printedWords, printerOf, printerState, reach, rowShowsFile, seenWords, showState, stockWords } from './printers.ts';

const printer = (over = {}) => ({
  name: 'warehouse',
  place: 'Hembree Park warehouse',
  prints: ['tag', 'bin'],
  stock: { name: '4 × 6 in (100 × 150 mm)', dpi: 203, width_in: 4, height_in: 5.9 },
  set_up: true,
  online: true,
  connected: true,
  seen_at: '2026-12-09T15:00:00.000Z',
  printed_at: null,
  problems: [],
  warnings: [],
  ...over,
});

const ON = { set_up: true, reachable: true };

const outcome = (over = {}) => ({
  kind: 'tag',
  printer: 'warehouse',
  place: 'Hembree Park warehouse',
  copies: 8,
  sent: 8,
  left: 0,
  online: true,
  connected: true,
  problems: [],
  warnings: [],
  stopped: null,
  error: null,
  again: false,
  next: 8,
  ...over,
});

test('price tags print at the store, piece, box and bin labels at the warehouse', () => {
  assert.equal(printerOf('price'), 'store');
  assert.equal(printerOf('tag'), 'warehouse');
  assert.equal(printerOf('bin'), 'warehouse');
});

test('a printer reads as set up, ready, connecting, off or what is wrong with it', () => {
  assert.deepEqual(printerState(undefined, ON), { tone: 'new', words: 'Not set up yet' });
  assert.deepEqual(printerState(printer({ set_up: false, online: false, connected: false }), ON), { tone: 'new', words: 'Not set up yet' });
  assert.deepEqual(printerState(printer(), ON), { tone: 'on', words: 'Ready' });
  assert.deepEqual(printerState(printer({ problems: ['The lid is open', 'Out of labels'] }), ON), { tone: 'problem', words: 'The\u00a0lid\u00a0is\u00a0open, out\u00a0of\u00a0labels' }, 'wraps between problems, never inside one');
  // A warning shows, after anything that stops it.
  assert.deepEqual(printerState(printer({ warnings: ['Labels running low'] }), ON), { tone: 'problem', words: 'Labels\u00a0running\u00a0low' });
  assert.equal(printerState(printer({ problems: ['Out of ribbon'], warnings: ['Labels running low'] }), ON).words, 'Out\u00a0of\u00a0ribbon');
  assert.deepEqual(printerState(printer({ online: false }), ON), { tone: 'connecting', words: 'Connecting' });
  assert.deepEqual(printerState(printer({ online: false, connected: false }), ON), { tone: 'off', words: 'Off' });
});

test('the store’s Brother reads as printed from the register, whatever the hub or printing from here says', () => {
  const brother = printer({ name: 'store', via: 'register', model: 'Brother QL-1110NWB', prints: ['price'], set_up: false, online: false, connected: false });
  const register = { tone: 'register', words: 'Printed from the register' };
  for (const answer of [ON, { set_up: true, reachable: false }, { set_up: false, reachable: false }]) assert.deepEqual(printerState(brother, answer), register);
  assert.equal(atRegister(brother), true);
  assert.equal(atRegister(printer()), false);
  assert.equal(atRegister(undefined), false);
  // Never a file where a Print button would be: there's nothing here to send it.
  assert.equal(rowShowsFile(false, printerState(brother, ON)), false);
});

test('a printer that can’t be checked says so, and isn’t called off or not set up', () => {
  // The hub didn't answer: Medusa sends every flag false, which must not read as "Not set up yet".
  const blank = printer({ set_up: false, online: false, connected: false });
  assert.deepEqual(printerState(blank, { set_up: true, reachable: false }), { tone: 'unknown', words: 'Can’t check right now' });
  // Medusa itself didn't answer.
  assert.deepEqual(printerState(undefined, UNKNOWN_PRINTERS), { tone: 'unknown', words: 'Can’t check right now' });
  // A Medusa that has no printers route yet hasn't switched printing on; any other failure is unknown, not off.
  assert.deepEqual(printersUnanswered(404), { set_up: false, reachable: false, printers: [] });
  assert.deepEqual(printerState(undefined, printersUnanswered(404)), { tone: 'new', words: 'Not set up yet' });
  assert.deepEqual(printersUnanswered(502), UNKNOWN_PRINTERS);
  assert.deepEqual(printersUnanswered(500), UNKNOWN_PRINTERS);
  // Printing isn't switched on at all.
  assert.deepEqual(printerState(blank, { set_up: false, reachable: false }), { tone: 'new', words: 'Not set up yet' });
});

test('a count of labels and the stock they print on read as words', () => {
  assert.equal(labelsWords('price', 1), '1 price tag');
  assert.equal(labelsWords('price', 1200), '1,200 price tags');
  assert.equal(labelsWords('tag', 1), '1 piece or box label');
  assert.equal(labelsWords('tag', 8), '8 piece and box labels');
  assert.equal(labelsWords('bin', 2), '2 bin labels');
  assert.equal(stockWords(printer().stock), '4 × 6 in (100 × 150 mm), 203\u00a0dpi');
  assert.equal(stockWords({ dpi: 300, width_in: 2, height_in: 1 }), '2 × 1 in, 300\u00a0dpi');
  assert.equal(stockWords({ dpi: 203, width_in: 4, height_in: 5.9 }), '4 × 5.9 in, 203\u00a0dpi');
});

test('what happened to a print, in one sentence', () => {
  assert.deepEqual(outcomeWords(outcome()), { ok: true, words: '8 piece and box labels printing at the warehouse.' });
  assert.deepEqual(outcomeWords(outcome({ problems: ['The lid is open'] })), {
    ok: false,
    words: '8 piece and box labels printing at the warehouse once it’s fixed: the lid is open.',
  });
  assert.deepEqual(outcomeWords(outcome({ copies: 50, sent: 40, left: 10, next: 40, online: false })), {
    ok: false,
    words: '40 piece and box labels printing at the warehouse, but the printer stopped part way: 10 didn’t print.',
  });
  assert.deepEqual(outcomeWords(outcome({ copies: 50, sent: 40, left: 10, next: 40, online: false, problems: ['Out of labels'] })), {
    ok: false,
    words: '40 piece and box labels printing at the warehouse, then the printer stopped: out of labels. Once it’s fixed, print the 10 that didn’t.',
  });
});

test('a print that went nowhere says why and what to do', () => {
  assert.deepEqual(outcomeWords(outcome({ kind: 'price', printer: 'store', sent: 0, left: 16, online: false, connected: false })), {
    ok: false,
    words: 'Nothing printed. The store printer is off. Print again once it’s on.',
  });
  assert.deepEqual(outcomeWords(outcome({ kind: 'price', printer: 'store', sent: 0, left: 16, online: false, connected: true })), {
    ok: false,
    words: 'Nothing printed. The store printer is still connecting. Try again in a minute.',
  });
  assert.deepEqual(outcomeWords(outcome({ sent: 0, left: 8, online: false, connected: false, stopped: 'hub', error: "Couldn't reach the print hub" })), {
    ok: false,
    words: 'Nothing printed at the warehouse: the printers can’t be reached right now. Try again in a minute.',
  });
  // Connected and open, and it has just answered that it can't print: the hub sends nothing
  // and answers exactly this (sunnyandranney-medusa workers/print-hub). Never "connecting" or "off".
  assert.deepEqual(outcomeWords(outcome({ sent: 0, left: 8, problems: ['Out of labels'] })), {
    ok: false,
    words: 'Nothing printed at the warehouse: out of labels. Print again once it’s fixed.',
  });
  assert.deepEqual(outcomeWords(outcome({ sent: 0, left: 8 })), {
    ok: false,
    words: 'Nothing printed at the warehouse: the printer didn’t take the labels. Try again in a minute.',
  });
  // Printing a whole run while another delivery's labels are going to the same printer.
  assert.deepEqual(
    outcomeWords(outcome({ sent: 0, left: 8, online: false, connected: false, stopped: 'busy', error: "The warehouse printer is busy with another print. Try again when it's done." })),
    { ok: false, words: 'Nothing printed at the warehouse: the printer is busy with another print. Try again when it’s done.' },
  );
});

test('a warning never reads as a print that’s held up', () => {
  assert.deepEqual(outcomeWords(outcome({ warnings: ['Labels running low'] })), {
    ok: true,
    words: '8 piece and box labels printing at the warehouse. Labels running low.',
  });
});

test('each reason a print stops says what to do about it', () => {
  const none = { sent: 0, left: 8, next: 0 };
  // Still on the delivery before: waiting is enough.
  assert.deepEqual(outcomeWords(outcome({ ...none, stopped: 'printing' })), {
    ok: false,
    words: 'Nothing printed at the warehouse: the printer is still on the labels before these. Print again once it’s done.',
  });
  // It ran out on them, so it won't be done until someone loads it.
  assert.match(outcomeWords(outcome({ ...none, stopped: 'printing', problems: ['Out of labels'] })).words, /out of labels. Print again once it’s fixed.$/);
  // Medusa's key is refused: trying again in a minute would never work, and the file does.
  assert.deepEqual(outcomeWords(outcome({ ...none, online: false, connected: false, stopped: 'setup', error: "The print hub doesn't accept this server's key (PRINT_HUB_KEY)" })), {
    ok: false,
    words: 'Nothing printed at the warehouse: printing straight to the printers isn’t working. Use “Download as a file instead”, below.',
  });
  // The answer was lost after the labels went: never "nothing printed", which would print them twice.
  assert.deepEqual(outcomeWords(outcome({ ...none, online: false, connected: false, stopped: 'unsure', error: "The print hub didn't answer in time" })), {
    ok: false,
    words: 'It isn’t certain what printed at the warehouse, so some of these may have. Check the printer before printing again.',
  });
  assert.equal(
    outcomeWords(outcome({ copies: 48, sent: 40, left: 8, next: 40, stopped: 'unsure', error: "The print hub didn't answer in time" })).words,
    '40 piece and box labels printing at the warehouse. It isn’t certain whether the other 8 did, so check the printer before printing them.',
  );
  assert.equal(
    outcomeWords(outcome({ copies: 48, sent: 40, left: 8, next: 40, again: true, stopped: 'unsure', error: "The print hub didn't answer in time" })).words,
    '40 piece and box labels printing at the warehouse. It isn’t certain whether the other 8 did, so check the printer first. Print again starts from the first one.',
  );
  // Still on the 40 it took: it hasn't stopped, and nobody needs to go and look at it.
  const part = { copies: 48, sent: 40, left: 8, next: 40 };
  assert.equal(
    outcomeWords(outcome({ ...part, stopped: 'printing' })).words,
    '40 piece and box labels printing at the warehouse. The printer is still on those, so the other 8 didn’t go. Print them once it’s done.',
  );
  assert.equal(
    outcomeWords(outcome({ ...part, stopped: 'printing', again: true })).words,
    '40 piece and box labels printing at the warehouse. The printer is still on those, so the other 8 didn’t go. Print again starts from the first one, once it’s done.',
  );
  assert.equal(
    outcomeWords(outcome({ ...part, stopped: 'setup', error: "The print hub doesn't accept this server's key (PRINT_HUB_KEY)" })).words,
    '40 piece and box labels printing at the warehouse, but the other 8 didn’t go: printing straight to the printers stopped working. Use “Download as a file instead”, below.',
  );
});

test('a reprint that stops part way says it starts over, since Medusa has no rest to send', () => {
  const part = { copies: 50, sent: 40, left: 10, next: 40, again: true };
  assert.equal(
    outcomeWords(outcome({ ...part, problems: ['Out of labels'] })).words,
    '40 piece and box labels printing at the warehouse, then the printer stopped: out of labels. Once it’s fixed, Print again starts from the first one.',
  );
  assert.equal(
    outcomeWords(outcome({ ...part, online: false })).words,
    '40 piece and box labels printing at the warehouse, but the printer stopped part way: 10 didn’t print. Print again starts from the first one.',
  );
});

test('a row keeps its file or its Print button when the printers can’t be checked', () => {
  const notSetUp = printer({ set_up: false, online: false, connected: false });
  const answer = { set_up: true, reachable: true, printers: [notSetUp] };
  // Known not set up: the file.
  assert.equal(rowShowsFile(false, printerState(notSetUp, answer)), true);
  // The next look can't check: the file stays, never a Print that would say the printer is off.
  const unknown = printerState(notSetUp, { ...answer, reachable: false });
  assert.equal(unknown.tone, 'unknown');
  assert.equal(rowShowsFile(true, unknown), true);
  // A printer known set up keeps its Print button through a failed look, and gets it once it's set up.
  assert.equal(rowShowsFile(false, unknown), false);
  assert.equal(rowShowsFile(true, printerState(printer(), answer)), false);
});

test('a request with no answer says so in plain words; any answer comes back as it is', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(reach('/x', undefined, 'The labels didn’t download. Check the connection and try again.'), {
      message: 'The labels didn’t download. Check the connection and try again.',
    });
    globalThis.fetch = async () => new Response('{"error":"no"}', { status: 502 });
    const res = await reach('/x', undefined, 'unused');
    assert.equal(res.status, 502);
  } finally {
    globalThis.fetch = real;
  }
});

test('a print with no outcome only says nothing printed when nothing can have', () => {
  const maybe = 'No answer came back, so some of these may have printed. Check the warehouse printer before printing again.';
  // The connection dropped with the labels on their way, or the admin stopped waiting for Medusa, or Medusa failed part way, or its answer couldn't be read.
  for (const got of [{ status: null }, { status: 502, error: 'Medusa took too long to answer.' }, { status: 504 }, { status: 500, error: 'An unknown error occurred.' }, { status: 503 }, { status: 200 }]) {
    assert.deepEqual(noOutcome('tag', { online: true, ...got }), { lost: true, words: maybe }, JSON.stringify(got));
  }
  // No connection to begin with: it can't have gone.
  assert.deepEqual(noOutcome('tag', { online: false, status: null }), { lost: false, words: 'That didn’t reach the printers. Check the connection and try again.' });
  // Medusa refused it before sending anything, and says why.
  const busy = "The warehouse printer is busy with another print. Try again when it's done.";
  assert.deepEqual(noOutcome('tag', { online: true, status: 409, error: busy }), { lost: false, words: busy });
  assert.deepEqual(noOutcome('tag', { online: true, status: 503, error: "Printing isn't set up on this server yet" }), { lost: false, words: "Printing isn't set up on this server yet" });
  assert.deepEqual(noOutcome('price', { online: true, status: 403 }), { lost: false, words: 'That didn’t print. Try again in a minute.' });
});

test('a row’s message folds away once a newer print of its kind makes it old news, and never for its own print', () => {
  const at = (kind, created_at, copies) => ({ kind, printer: 'warehouse', copies, staff_id: 'jose@example.com', created_at });
  const first = at('tag', '2026-12-09T22:00:00.000Z', 40);
  // "40 printing, then the printer stopped … print the 8 that didn’t": it stands on its own print.
  const said = { since: first.created_at, until: 1 };
  assert.equal(oldNews([first], 'tag', said), false);
  assert.equal(oldNews([first, at('price', '2026-12-09T22:05:00.000Z', 16)], 'tag', said), false);
  // Someone prints the 8 from another phone.
  assert.equal(oldNews([first, at('tag', '2026-12-09T22:05:00.000Z', 8)], 'tag', said), true);
  // "Nothing printed", said before anything of its kind had.
  assert.equal(oldNews([], 'tag', { since: null, until: 1 }), false);
  assert.equal(oldNews([first], 'tag', { since: null, until: 1 }), true);
  assert.equal(oldNews(null, 'tag', { since: null, until: 1 }), false);
  // A print of 40 whose answer came without the run: its own 40, seen at the next look, aren't newer, and one more is.
  const own = { since: null, until: 41 };
  assert.equal(oldNews([at('tag', '2026-12-09T22:00:00.000Z', 40)], 'tag', own), false);
  assert.equal(oldNews([at('tag', '2026-12-09T22:00:00.000Z', 40), at('tag', '2026-12-09T22:01:00.000Z', 8)], 'tag', own), true);
});

test('an answer that a newer one passed on the way is known as old', () => {
  const print = (kind) => ({ kind, printer: 'store', copies: 1, staff_id: 'jose@example.com', created_at: '2026-12-09T22:00:00.000Z' });
  assert.equal(overtaken({ prints: [print('price')] }, { prints: [print('price'), print('tag')] }), true);
  assert.equal(overtaken({ prints: [print('price'), print('tag')] }, { prints: [print('price')] }), false);
  // The same prints: a tag retired since may have changed what's left, so it counts.
  assert.equal(overtaken({ prints: [print('price')] }, { prints: [print('price')] }), false);
  assert.equal(overtaken({}, {}), false);
});

test('a print whose answer was lost says it went once Medusa has recorded every label it asked for, and not before', () => {
  const at = (created_at, copies) => ({ kind: 'tag', printer: 'warehouse', copies, staff_id: 'jose@example.com', created_at });
  const asked = { since: '2026-12-09T22:00:00.000Z', until: 48 };
  const old = at('2026-12-09T22:00:00.000Z', 48);
  const { words } = noOutcome('tag', { online: true, status: null });
  assert.deepEqual(lostWords('tag', words, asked, [old]), { ok: false, words });
  const part = at('2026-12-09T22:01:00.000Z', 40);
  assert.deepEqual(lostWords('tag', words, asked, [old, part]), { ok: false, words });
  assert.deepEqual(lostWords('tag', words, asked, [old, part, at('2026-12-09T22:01:02.000Z', 8)]), { ok: true, words: '48 piece and box labels printing at the warehouse.' });
});

test('a kind’s button prints it, prints only the rest from where its printer stopped, or prints it again', () => {
  assert.deepEqual(printAction(null, 'store'), { label: 'Print at the store', again: false, primary: true });
  assert.deepEqual(printAction({ done: 0, left: 13 }, 'store'), { label: 'Print at the store', again: false, primary: true });
  // Medusa sends only the labels no print has: the button says how many that is.
  assert.deepEqual(printAction({ done: 1, left: 3 }, 'warehouse'), { label: 'Print the 3 that didn’t', again: false, primary: true });
  assert.deepEqual(printAction({ done: 4, left: 1 }, 'warehouse'), { label: 'Print the 1 that didn’t', again: false, primary: true });
  // Once all have printed, the button prints them all again, and says so.
  assert.deepEqual(printAction({ done: 4, left: 0 }, 'warehouse'), { label: 'Print again', again: true, primary: false });
});

test('a run’s print rows: one per kind with labels to print, at its printer, with the last print and what its button does', () => {
  const answer = { set_up: true, reachable: true, printers: [printer(), printer({ name: 'store', prints: ['price'] })] };
  const prints = [
    { kind: 'price', printer: 'store', copies: 13, staff_id: 'a@example.com', created_at: '2026-12-09T15:00:00.000Z' },
    { kind: 'price', printer: 'store', copies: 13, staff_id: 'b@example.com', created_at: '2026-12-09T16:00:00.000Z' },
    { kind: 'tag', printer: 'warehouse', copies: 1, staff_id: 'b@example.com', created_at: '2026-12-09T16:00:00.000Z' },
  ];
  const progress = [
    { kind: 'price', labels: 2, copies: 13, done: 2, left: 0 },
    { kind: 'tag', labels: 4, copies: 4, done: 1, left: 3 },
  ];
  const rows = printRows({ price_labels: 13, tags: 4, prints, progress }, answer);
  assert.deepEqual(
    rows.map((r) => [r.kind, r.count, r.left, r.printer, r.last?.staff_id ?? null, r.status?.name, r.action.label]),
    [
      ['price', 13, 0, 'store', 'b@example.com', 'store', 'Print again'],
      ['tag', 4, 3, 'warehouse', 'b@example.com', 'warehouse', 'Print the 3 that didn’t'],
    ],
  );
  // Tags all retired: nothing to print, so no row, whatever the run's line counts say.
  const retired = printRows({ price_labels: 13, tags: 4, prints, progress: [progress[0], { kind: 'tag', labels: 0, copies: 0, done: 0, left: 0 }] }, answer);
  assert.deepEqual(retired.map((r) => r.kind), ['price']);
});

test('a run from a Medusa that doesn’t send progress or prints yet still shows its rows', () => {
  const rows = printRows({ price_labels: 2, tags: 3 }, UNKNOWN_PRINTERS);
  assert.deepEqual(rows.map((r) => [r.kind, r.count, r.last, r.status, r.action.label]), [
    ['price', 2, null, undefined, 'Print at the store'],
    ['tag', 3, null, undefined, 'Print at the warehouse'],
  ]);
  const printed = printRows({ price_labels: 2, tags: 0, prints: [{ kind: 'price', printer: 'store', copies: 2, staff_id: 'a@example.com', created_at: '2026-12-09T15:00:00.000Z' }] }, UNKNOWN_PRINTERS);
  assert.deepEqual(printed.map((r) => r.action.label), ['Print again']);
});

test('a last print names whoever printed it when the staff list has them, and reads as their email when not', () => {
  const names = { 'ana@example.com': 'Ana Ruiz' };
  assert.equal(printedWords({ created_at: '2026-12-09T20:04:00Z', staff_id: 'Ana@Example.com ' }, names), 'Printed Dec 9, 3:04 PM by Ana Ruiz');
  assert.equal(printedWords({ created_at: '2026-12-09T20:04:00Z', staff_id: 'new@example.com' }, names), 'Printed Dec 9, 3:04 PM by new@example.com');
});

test('problems read the same in the pill and mid-sentence, lowering a capitalized word but never one in capitals', () => {
  assert.equal(printerState(printer({ problems: ['ZPL error', 'Out of labels'] }), ON).words, 'ZPL\u00a0error, out\u00a0of\u00a0labels');
  const mid = outcomeWords(outcome({ copies: 50, sent: 40, left: 10, next: 40, online: true, problems: ['ZPL error', 'Out of labels'] }));
  assert.match(mid.words, /then the printer stopped: ZPL error, out of labels\./);
  const first = outcomeWords(outcome({ copies: 50, sent: 40, left: 10, next: 40, online: true, problems: ['The lid is open', 'Out of labels'] }));
  assert.match(first.words, /then the printer stopped: the lid is open, out of labels\./);
});

test('a run’s header says when it printed, by whom when someone was recorded, and nothing before it has', () => {
  const names = { 'ana@example.com': 'Ana Ruiz' };
  assert.equal(printedLine({ printed_at: '2026-12-09T20:04:00Z', printed_by: 'ana@example.com' }, names), ' Printed Wed, Dec 9 by Ana Ruiz.');
  assert.equal(printedLine({ printed_at: '2026-12-09T20:04:00Z', printed_by: null }, names), ' Printed Wed, Dec 9.');
  assert.equal(printedLine({ printed_at: null, printed_by: null }, names), '');
});

test('answers show in the order they were asked for: a slow one never replaces a newer one, and is still shown when none is newer', () => {
  const ask = inOrder();
  const first = ask();
  const second = ask();
  const third = ask();
  // The second answers first. The first is older than what's shown, so it's dropped.
  assert.equal(second(), true);
  assert.equal(first(), false);
  assert.equal(third(), true);
  // Every answer slower than the next question still shows, one after another.
  const a = ask();
  const b = ask();
  assert.equal(a(), true);
  const c = ask();
  assert.equal(b(), true);
  assert.equal(c(), true);
});

test('a run marked printed by hand offers a kind no printer was sent, but not as the next thing to do', () => {
  const progress = [
    { kind: 'price', labels: 2, copies: 13, done: 0, left: 13 },
    { kind: 'tag', labels: 4, copies: 4, done: 1, left: 3 },
  ];
  const prints = [{ kind: 'tag', printer: 'warehouse', copies: 1, staff_id: 'jose', created_at: '2026-12-09T15:00:00.000Z' }];
  const run = { price_labels: 13, tags: 4, progress, prints };
  const actions = (over) => printRows({ ...run, ...over }, UNKNOWN_PRINTERS).map((r) => [r.action.label, r.action.primary]);
  assert.deepEqual(actions({ printed_at: null }), [['Print at the store', true], ['Print the 3 that didn’t', true]]);
  // The half-printed kind still has labels a printer here was sent the rest of, so it stays the thing to do.
  assert.deepEqual(actions({ printed_at: '2026-12-09T16:00:00.000Z' }), [['Print at the store', false], ['Print the 3 that didn’t', true]]);
});

test('a file saves under its name when it comes, and an error never does: its words show instead', async () => {
  const before = { fetch: globalThis.fetch, document: globalThis.document, make: URL.createObjectURL, drop: URL.revokeObjectURL };
  const saved = [];
  globalThis.document = { createElement: () => ({ click() { saved.push([this.download, this.href]); }, remove() {} }), body: { appendChild() {} } };
  URL.createObjectURL = (blob) => `blob:${blob.size}:${blob.type}`;
  URL.revokeObjectURL = () => {};
  const file = { name: 'PO-0105-price-tags.zpl', type: 'application/octet-stream', unreachable: 'Check the connection.', failed: 'It didn’t download.' };
  const answers = (res) => { globalThis.fetch = async () => (res instanceof Error ? Promise.reject(res) : res); };
  try {
    answers(new Response('^XA^XZ'));
    await downloadFile('/zpl', file);
    assert.deepEqual(saved, [['PO-0105-price-tags.zpl', 'blob:6:application/octet-stream']]);
    const says = async (res, words) => {
      answers(res);
      await assert.rejects(downloadFile('/zpl', file), { message: words });
    };
    await says(new TypeError('Failed to fetch'), 'Check the connection.');
    await says(new Response('{"error":"The hub can’t be reached"}', { status: 503 }), 'The hub can’t be reached');
    await says(new Response('<h1>Bad gateway</h1>', { status: 502 }), 'It didn’t download.');
    // The answer came and then dropped part way.
    await says({ ok: true, text: () => Promise.reject(new TypeError('Load failed')) }, 'Check the connection.');
    assert.equal(saved.length, 1);
  } finally {
    Object.assign(globalThis, { fetch: before.fetch, document: before.document });
    Object.assign(URL, { createObjectURL: before.make, revokeObjectURL: before.drop });
  }
});

test('a printer’s pill changes its words only when they change, so a look every few seconds isn’t read out again', () => {
  let writes = 0;
  const words = { text: 'Ready', get textContent() { return this.text; }, set textContent(t) { writes += 1; this.text = t; } };
  const pill = { dataset: { tone: 'on' }, querySelector: () => words };
  const card = { querySelector: () => pill };
  showState(card, { tone: 'on', words: 'Ready' });
  assert.equal(writes, 0);
  showState(card, { tone: 'problem', words: 'Out of labels' });
  assert.deepEqual([pill.dataset.tone, words.text, writes], ['problem', 'Out of labels', 1]);
  // A row without a pill, as before printing is switched on, is left alone.
  showState({ querySelector: () => null }, { tone: 'off', words: 'Off' });
});

test('a printer that’s connected was seen now, however long ago it last said something', () => {
  const days = '2026-12-05T20:00:00.000Z';
  assert.equal(seenWords({ online: true, connected: true, seen_at: days }), 'Now');
  assert.equal(seenWords({ online: false, connected: true, seen_at: days }), 'Now', 'connecting');
  assert.equal(seenWords({ online: false, connected: false, seen_at: days }), 'Dec 5, 3:00 PM');
  assert.equal(seenWords({ online: false, connected: false, seen_at: null }), 'Never');
});

test('marking a run printed by hand names what a working printer hasn’t been sent, and asks nothing otherwise', () => {
  assert.equal(markAsk([{ kind: 'tag', left: 8 }]), '8 piece and box labels haven’t gone to the warehouse printer. Mark them as printed anyway?');
  assert.equal(markAsk([{ kind: 'price', left: 1 }]), '1 price tag hasn’t gone to the store printer. Mark it as printed anyway?');
  assert.equal(markAsk([{ kind: 'price', left: 16 }, { kind: 'tag', left: 1 }]), '16 price tags and 1 piece or box label haven’t gone to their printers. Mark them as printed anyway?');
  assert.equal(markAsk([{ kind: 'price', left: 0 }]), null);
  assert.equal(markAsk([]), null, 'both printers take their files by hand');
});

test('price tags waiting at the register are said, and stop being said once it prints them', () => {
  const brother = printer({ name: 'store', via: 'register', prints: ['price'], set_up: false, online: false, connected: false });
  const zebra = printer();
  const price = (left) => ({ status: brother, left });
  const tag = (left) => ({ status: zebra, left });
  assert.equal(waitingAtRegister(price(13)), true);
  assert.equal(waitingAtRegister(price(0)), false);
  assert.equal(waitingAtRegister(tag(4)), false);
  // Before Medusa says which is the register's, nothing is said to wait there.
  assert.equal(waitingAtRegister({ status: undefined, left: 13 }), false);

  // A transfer's price tags alone: they're what's left, at the register.
  assert.equal(labelsHeading({ printed_at: null }, [price(13)]), 'Price tags waiting at the register');
  assert.equal(labelsHeading({ printed_at: null }, [price(13), tag(4)]), 'Labels are ready');
  assert.equal(labelsHeading({ printed_at: null }, [price(13), tag(0)]), 'Price tags waiting at the register');
  // Marked printed by hand, the price tags still wait: the heading doesn't say all printed.
  assert.equal(labelsHeading({ printed_at: '2026-12-14T15:00:00Z' }, [price(13), tag(4)]), 'Price tags waiting at the register');
  assert.equal(labelsHeading({ printed_at: '2026-12-14T15:00:00Z' }, [price(0), tag(0)]), 'Labels printed');
  assert.equal(labelsHeading(null, []), 'Labels');

  assert.equal(markLabel([price(13), tag(4)]), 'Mark the piece and box labels as printed');
  assert.equal(markLabel([price(0), tag(4)]), 'Mark all as printed');
  assert.equal(markAsk([{ kind: 'tag', left: 4 }], 13), '4 piece and box labels haven’t gone to the warehouse printer. Mark them as printed anyway? The 13 price tags waiting at the register stay there until it prints them.');
  assert.equal(markAsk([], 13), 'Mark the piece and box labels as printed? The 13 price tags waiting at the register stay there until it prints them.');
  assert.equal(markAsk([], 0), null);
  // Medusa naming a kind as the register's is the step to take, not a failure.
  assert.deepEqual(outcomeWords({ kind: 'price', printer: 'store', copies: 13, sent: 0, left: 13, online: false, connected: false, problems: [], warnings: [], stopped: 'register', error: 'Price tags print from the register at 109 Oak Street', again: false }), { ok: true, words: REGISTER_STEP });
});

test('the labels page offers nothing to print or download for price tags the register prints', () => {
  const page = readFileSync(new URL('../pages/admin/receiving/labels/[run].astro', import.meta.url), 'utf8');
  const row = page.slice(page.indexOf("{register ? ("), page.indexOf(") : printers.set_up ? ("));
  assert.match(row, /data-waiting hidden=\{!waitingAtRegister\(r\)\}/, 'the register row has its step, hidden once printed');
  assert.doesNotMatch(row, /data-print|data-download/, 'and no Print or file');
  assert.match(page, /fromHere\.length > 0 && \(!printers\.set_up \|\| !run\.printed_at\)/, 'the file and mark section is only for what prints from here');
  assert.match(page, /\{fromHere\.map\(\(r\) => \(/, 'and so are the downloads');
  // While the page is open, the step goes once the register prints, with printing from here on or not.
  assert.match(page, /step\.hidden = !waitingAtRegister\(r\)/);
  assert.match(page, /const follows = switchedOn \|\| Boolean\(document\.querySelector\('\[data-waiting\]'\)\)/);
});
