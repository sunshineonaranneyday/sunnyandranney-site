/**
 * The store's label printers, as the admin shows them. Medusa sends the warehouse's labels
 * through the print hub (sunnyandranney-medusa workers/print-hub); the admin only asks how
 * it is and tells Medusa to print. The store's is a Brother the register prints the price
 * tags on, so the admin only shows it. See sunnyandranney-medusa spec/labels, "Printing".
 */

import { nameFor } from './admin/staff-names.mjs';
import { day } from './buying.ts';

export type PrintKind = 'price' | 'tag' | 'bin';
export type PrinterName = 'warehouse' | 'store';

export interface LabelStock {
  /** What people call it, as it's sold: "4 × 6 in (100 × 150 mm)". */
  name?: string;
  dpi: number;
  width_in: number;
  height_in: number;
}

export interface PrinterStatus {
  name: PrinterName;
  place: string;
  /** `register`: the register beside it prints on it, and the hub knows nothing of it. */
  via?: 'hub' | 'register';
  /** "Brother QL-1110NWB". */
  model?: string;
  prints: PrintKind[];
  stock: LabelStock;
  set_up: boolean;
  online: boolean;
  connected: boolean;
  seen_at: string | null;
  printed_at: string | null;
  /** What stops it printing: "Out of labels". */
  problems: string[];
  /** What it prints through: "Labels running low". */
  warnings: string[];
}

export interface PrintersAnswer {
  /** Printing is switched on: Medusa has the print hub's key. */
  set_up: boolean;
  /** The hub answered just now. When it didn't, the printers' state is unknown. */
  reachable: boolean;
  printers: PrinterStatus[];
}

/** What the admin knows when it couldn't ask Medusa about the printers at all. */
export const UNKNOWN_PRINTERS: PrintersAnswer = { set_up: true, reachable: false, printers: [] };

/**
 * What a printers question Medusa couldn't answer means. A Medusa with no printers route (404)
 * has no printing yet, so it isn't switched on; any other failure leaves the printers unknown for now.
 */
export function printersUnanswered(status: number): PrintersAnswer {
  return status === 404 ? { set_up: false, reachable: false, printers: [] } : { ...UNKNOWN_PRINTERS };
}

/**
 * Why a print sent nothing more, when the printer itself isn't what stopped it: its printer
 * was `busy` with another print, or still `printing` the labels before; the print `hub`
 * couldn't be asked; Medusa's own printing `setup` is refused, so waiting won't fix it; the
 * answer was lost and it's `unsure` whether some printed; or they're the `register`'s to print.
 */
export type Stopped = 'busy' | 'printing' | 'hub' | 'setup' | 'unsure' | 'register';

/** What a print sent: `outcomes` in the answer to POST labels/runs/:id/print, one per kind. Counts are stickers, copies and all. */
export interface PrintOutcome {
  kind: 'price' | 'tag';
  printer: PrinterName;
  place: string;
  /** Stickers this print was for: the ones not printed yet, or all of them again. */
  copies: number;
  /** Sent to the printer, in order. The hub keeps none to send later. */
  sent: number;
  /** Didn't go. */
  left: number;
  /** The printer's print channel is open. */
  online: boolean;
  /** The printer is connected, though maybe still opening its print channel. */
  connected: boolean;
  /** What stops the printer: "Out of labels". */
  problems: string[];
  /** What it prints through: "Labels running low". */
  warnings: string[];
  stopped: Stopped | null;
  /** Medusa's own words for `stopped`. The admin says it its own way, for whoever is printing. */
  error: string | null;
  /** It printed every label again, not only the ones that hadn't. */
  again: boolean;
  /** How many of its labels the printer took, in order. */
  next: number;
}

/** A print of one kind, as Medusa records it. */
export interface RunPrint {
  kind: PrintKind;
  printer: string;
  /** Stickers it sent. */
  copies: number;
  staff_id: string;
  created_at: string;
}

/**
 * How far a kind of a run's labels has printed, from Medusa: the `labels` it has now (a
 * price label's copies print as one), the `copies` they make, how many have printed
 * (`done`), and the stickers `left`.
 */
export interface KindProgress {
  kind: 'price' | 'tag';
  labels: number;
  copies: number;
  done: number;
  left: number;
}

/** The printer that prints a kind of label (the owner, December 9, 2026). */
export const printerOf = (kind: PrintKind): PrinterName => (kind === 'price' ? 'store' : 'warehouse');

export const PRINTER_TITLE: Record<PrinterName, string> = { warehouse: 'Warehouse printer', store: 'Store printer' };

/** Where, in a few words, for a button: "at the store". */
export const AT: Record<PrinterName, string> = { warehouse: 'at the warehouse', store: 'at the store' };

/** "Out of labels" → "out of labels", for the middle of a sentence; a word in capitals, like "ZPL error", stays as it is. */
const lowerFirst = (w: string) => (/^[A-Z][a-z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w);

/** Problems as one phrase, capital only at its start: "The lid is open, out of labels". */
const sentenceOf = (problems: string[]) => problems.map((w, i) => (i === 0 ? w : lowerFirst(w))).join(', ');

/** The same phrase for a pill, which wraps between problems and never inside one: "Out of ribbon, / the lid is open". */
const pillOf = (problems: string[]) => sentenceOf(problems.map((w) => w.replaceAll(' ', '\u00a0')));

/** `connecting` clears up on its own; `problem` needs someone at the printer. */
export type Tone = 'on' | 'connecting' | 'problem' | 'off' | 'new' | 'unknown' | 'register';

/** Whether the register prints this printer's labels, so nothing here sends it any. */
export const atRegister = (p: PrinterStatus | undefined): boolean => p?.via === 'register';

/** What to do about price tags waiting at the store. */
export const REGISTER_STEP = 'Print them from either register at the store: open the menu, then Print price tags.';

/** Whether a row's labels are waiting for the store's register to print them. */
export const waitingAtRegister = (row: { status: PrinterStatus | undefined; left: number }): boolean => atRegister(row.status) && row.left > 0;

/**
 * The labels page's heading. Price tags still waiting at the register say so, once nothing
 * else is left to print here or the run has been marked printed: it isn't all printed yet.
 */
export function labelsHeading(run: { printed_at?: string | null } | null, rows: { status: PrinterStatus | undefined; left: number }[]): string {
  if (!run) return 'Labels';
  const register = rows.some(waitingAtRegister);
  const here = rows.some((r) => !atRegister(r.status) && r.left > 0);
  if (register && (run.printed_at || !here)) return 'Price tags waiting at the register';
  if (run.printed_at) return 'Labels printed';
  return rows.length ? 'Labels are ready' : 'Labels';
}

/** The button that marks a run printed, saying what it marks: not price tags the register has yet to print. */
export const markLabel = (rows: { status: PrinterStatus | undefined; left: number }[]): string =>
  rows.some(waitingAtRegister) ? 'Mark the piece and box labels as printed' : 'Mark all as printed';

/**
 * A printer's state in a few plain words, and its tone. A printer can be printed to
 * unless it's `new`: one that can't be checked may still print, and the print says how it went.
 */
export function printerState(p: PrinterStatus | undefined, answer: Pick<PrintersAnswer, 'set_up' | 'reachable'>): { tone: Tone; words: string } {
  // The register prints on it, whether printing from here is on or not.
  if (atRegister(p)) return { tone: 'register', words: 'Printed from the register' };
  if (!answer.set_up) return { tone: 'new', words: 'Not set up yet' };
  if (!answer.reachable) return { tone: 'unknown', words: 'Can’t check right now' };
  if (!p || !p.set_up) return { tone: 'new', words: 'Not set up yet' };
  if (p.online && p.problems.length) return { tone: 'problem', words: pillOf(p.problems) };
  // It prints, but someone should load it soon.
  if (p.online && p.warnings.length) return { tone: 'problem', words: pillOf(p.warnings) };
  if (p.online) return { tone: 'on', words: 'Ready' };
  if (p.connected) return { tone: 'connecting', words: 'Connecting' };
  return { tone: 'off', words: 'Off' };
}

/** Put a printer's state on its pill, in `el`. Words that haven't changed are left alone, so a look every few seconds isn't read out again. */
export function showState(el: HTMLElement, state: { tone: Tone; words: string }): void {
  const pill = el.querySelector<HTMLElement>('[data-state]');
  const words = pill?.querySelector<HTMLElement>('[data-words]');
  if (pill) pill.dataset.tone = state.tone;
  if (words && words.textContent !== state.words) words.textContent = state.words;
}

/**
 * Whether a printer's row offers its file where the Print button would be: once the
 * printer is known not to be set up. An answer that couldn't check the printers keeps
 * what the row showed, so a printer known not set up never offers a Print that can't go.
 */
export function rowShowsFile(showed: boolean, state: { tone: Tone }): boolean {
  return state.tone === 'unknown' ? showed : state.tone === 'new';
}

/**
 * fetch, except a request that got no answer (no connection, or it dropped on the way
 * there or back) throws `words` instead of the browser's own "Failed to fetch" or "Load
 * failed". An answer, whatever it is, comes back as it is. Only for what's safe to ask
 * again, like a download: a print with no answer may have printed (see noOutcome).
 */
export async function reach(url: string, init: RequestInit | undefined, words: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(words);
  }
}

/**
 * Asks for a file and saves it as `name`. When it doesn't come, throws the words to show:
 * `unreachable` when no answer came, or else what the server said, or `failed`. An error is
 * never saved as the file.
 */
export async function downloadFile(url: string, file: { name: string; type: string; unreachable: string; failed: string }): Promise<void> {
  const res = await reach(url, undefined, file.unreachable);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? file.failed);
  // The answer can still drop part way through.
  const text = await res.text().catch(() => {
    throw new Error(file.unreachable);
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: file.type }));
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/**
 * For a page Medusa gave nothing to show: asks `url` again every 5 seconds while the page is
 * in view, and loads the page afresh once Medusa answers, whatever it says.
 */
export function reloadOnceAnswered(url: string): void {
  const retry = window.setInterval(async () => {
    if (document.visibilityState !== 'visible') return;
    const res = await fetch(url).catch(() => null);
    if (res && res.status < 500) {
      window.clearInterval(retry);
      window.location.reload();
    }
  }, 5_000);
}

/** "13 price tags": a count and what they are. */
export function labelsWords(kind: PrintKind, n: number): string {
  const one = { price: 'price tag', tag: 'piece or box label', bin: 'bin label' }[kind];
  const many = { price: 'price tags', tag: 'piece and box labels', bin: 'bin labels' }[kind];
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

const inches = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** "4 × 6 in (100 × 150 mm), 203 dpi": the labels a printer is loaded with. "203 dpi" never breaks across lines. */
export function stockWords(stock: LabelStock): string {
  return `${stock.name ?? `${inches(stock.width_in)} × ${inches(stock.height_in)} in`}, ${stock.dpi}\u00a0dpi`;
}

/** "Dec 9, 3:04 PM", in the store's time. */
export const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

/** When a printer was last heard from. One that's connected is here now: the hub keeps a time only for when it connects or says something. */
export const seenWords = (p: Pick<PrinterStatus, 'online' | 'connected' | 'seen_at'>): string =>
  p.online || p.connected ? 'Now' : p.seen_at ? when(p.seen_at) : 'Never';

/**
 * What to ask before marking a run printed by hand, given the kinds whose printer is
 * working: "8 piece and box labels haven't gone to the warehouse printer. Mark them as
 * printed anyway?" Null when there's nothing to ask.
 */
export function markAsk(rows: { kind: 'price' | 'tag'; left: number }[], atRegisterLeft = 0): string | null {
  const waiting = rows.filter((r) => r.left > 0);
  // Marking doesn't print them: they stay on the registers' list.
  const there = atRegisterLeft > 0 ? ` The ${labelsWords('price', atRegisterLeft)} waiting at the register stay there until it prints them.` : '';
  if (!waiting.length) return there ? `Mark the piece and box labels as printed?${there}` : null;
  const one = waiting.length === 1 && waiting[0].left === 1;
  const what = waiting.map((r) => labelsWords(r.kind, r.left)).join(' and ');
  const where = waiting.length === 1 ? `the ${printerOf(waiting[0].kind)} printer` : 'their printers';
  return `${what} ${one ? 'hasn’t' : 'haven’t'} gone to ${where}. Mark ${one ? 'it' : 'them'} as printed anyway?${there}`;
}

/** "Printed Dec 9, 3:04 PM by Ana Ruiz": a kind's last print. */
export function printedWords(last: Pick<RunPrint, 'created_at' | 'staff_id'>, names: Record<string, string>): string {
  return `Printed ${when(last.created_at)} by ${nameFor(last.staff_id, names)}`;
}

/** " Printed Wed, Dec 9 by Ana Ruiz.": the end of a run's header line once it has printed, without "by" when nobody was recorded. */
export function printedLine(run: { printed_at: string | null; printed_by?: string | null }, names: Record<string, string>): string {
  if (!run.printed_at) return '';
  return ` Printed ${day(run.printed_at)}${run.printed_by ? ` by ${nameFor(run.printed_by, names)}` : ''}.`;
}

/** "16 price tags printing at the store": what a printer was sent. */
function wentWords(kind: 'price' | 'tag', n: number): string {
  const words = `${labelsWords(kind, n)} printing ${AT[printerOf(kind)]}`;
  return `${words[0].toUpperCase()}${words.slice(1)}`;
}

/**
 * What a print that came back without its outcome means. Only a refusal says nothing was
 * sent: Medusa's own (4xx, or 503 when printing isn't switched on), in its words, or no
 * connection to begin with. Anything else (the request dropped, the admin stopped waiting
 * for Medusa, Medusa failed part way) is `lost`: labels may be printing, and only the run
 * says which. `status` is null when no answer came at all.
 */
export function noOutcome(kind: 'price' | 'tag', got: { online: boolean; status: number | null; error?: string }): { lost: boolean; words: string } {
  if (got.status === null && !got.online) return { lost: false, words: 'That didn’t reach the printers. Check the connection and try again.' };
  if (got.status !== null && got.status >= 400 && got.status < 500) return { lost: false, words: got.error ?? 'That didn’t print. Try again in a minute.' };
  if (got.status === 503 && got.error) return { lost: false, words: got.error };
  return { lost: true, words: `No answer came back, so some of these may have printed. Check the ${printerOf(kind)} printer before printing again.` };
}

/**
 * What a row's message about a print stands on: the kind's last print when it was said
 * (`since`, null for none), and how many stickers printed after that make it old news
 * (`until`). One, for a message that says how a print went: any newer print, here or on
 * another device, changes what's left. All it asked for, when its answer was lost: until
 * Medusa has recorded every one, some may have printed that nobody can say.
 */
export interface Said {
  since: string | null;
  until: number;
}

/** Whether the run's prints have overtaken what a row says. */
export function oldNews(prints: RunPrint[] | null | undefined, kind: PrintKind, said: Said): boolean {
  const since = said.since ? Date.parse(said.since) : -Infinity;
  const stickers = (prints ?? []).filter((p) => p.kind === kind && Date.parse(p.created_at) > since).reduce((n, p) => n + p.copies, 0);
  return stickers >= said.until;
}

/**
 * Whether an answer about a run is older than one already seen, as when a run's two kinds
 * print at once and their answers cross on the way. Medusa only ever adds prints.
 */
export const overtaken = (run: { prints?: RunPrint[] | null }, seen: { prints?: RunPrint[] | null }): boolean =>
  (run.prints?.length ?? 0) < (seen.prints?.length ?? 0);

/**
 * What to say of a print whose answer was lost, once the run has been looked at again:
 * that it went, when Medusa has recorded every label it asked for, or else that some may have.
 */
export function lostWords(kind: 'price' | 'tag', words: string, said: Said, prints: RunPrint[] | null | undefined): { ok: boolean; words: string } {
  return oldNews(prints, kind, said) ? { ok: true, words: `${wentWords(kind, said.until)}.` } : { ok: false, words };
}

/** What happened to one kind's labels, in a sentence, and whether it all went. */
export function outcomeWords(o: PrintOutcome): { ok: boolean; words: string } {
  const at = AT[o.printer];
  // Mid-sentence, so its first word is lower case too: "then the printer stopped: out of labels".
  const problems = lowerFirst(sentenceOf(o.problems));
  // Not a failure: they're the register's to print.
  if (o.stopped === 'register') return { ok: true, words: REGISTER_STEP };
  if (o.sent === 0) {
    if (o.stopped === 'busy') return { ok: false, words: `Nothing printed ${at}: the printer is busy with another print. Try again when it’s done.` };
    if (o.stopped === 'unsure') return { ok: false, words: `It isn’t certain what printed ${at}, so some of these may have. Check the printer before printing again.` };
    if (o.stopped === 'setup') return { ok: false, words: `Nothing printed ${at}: printing straight to the printers isn’t working. Use “Download as a file instead”, below.` };
    if (o.stopped === 'hub') return { ok: false, words: `Nothing printed ${at}: the printers can’t be reached right now. Try again in a minute.` };
    if (!o.online && o.connected) return { ok: false, words: `Nothing printed. The ${o.printer} printer is still connecting. Try again in a minute.` };
    if (!o.online) return { ok: false, words: `Nothing printed. The ${o.printer} printer is off${problems ? `: ${problems}` : ''}. Print again once it’s on.` };
    if (problems) return { ok: false, words: `Nothing printed ${at}: ${problems}. Print again once it’s fixed.` };
    if (o.stopped === 'printing') return { ok: false, words: `Nothing printed ${at}: the printer is still on the labels before these. Print again once it’s done.` };
    return { ok: false, words: `Nothing printed ${at}: the printer didn’t take the labels. Try again in a minute.` };
  }
  const Went = wentWords(o.kind, o.sent);
  if (o.left > 0) {
    const left = o.left.toLocaleString('en-US');
    if (o.stopped === 'unsure') {
      const next = o.again ? 'check the printer first. Print again starts from the first one' : 'check the printer before printing them';
      return { ok: false, words: `${Went}. It isn’t certain whether the other ${left} did, so ${next}.` };
    }
    // Say why it stopped when the printer said, and what to do about the rest. A reprint has
    // no "rest": these all printed before, so Medusa starts it over.
    if (problems) {
      const next = o.again ? 'Print again starts from the first one' : `print the ${left} that didn’t`;
      return { ok: false, words: `${Went}, then the printer stopped: ${problems}. Once it’s fixed, ${next}.` };
    }
    // It hasn't stopped: it's still on the ones it took, so the rest have to wait for those.
    if (o.stopped === 'printing') {
      const next = o.again ? 'Print again starts from the first one, once it’s done' : 'Print them once it’s done';
      return { ok: false, words: `${Went}. The printer is still on those, so the other ${left} didn’t go. ${next}.` };
    }
    if (o.stopped === 'setup') return { ok: false, words: `${Went}, but the other ${left} didn’t go: printing straight to the printers stopped working. Use “Download as a file instead”, below.` };
    return { ok: false, words: `${Went}, but the printer stopped part way: ${left} didn’t print.${o.again ? ' Print again starts from the first one.' : ''}` };
  }
  // The printer keeps what it was sent and prints it once the problem is fixed, so say what to fix.
  if (problems) return { ok: false, words: `${Went} once it’s fixed: ${problems}.` };
  return { ok: true, words: o.warnings.length ? `${Went}. ${sentenceOf(o.warnings)}.` : `${Went}.` };
}

/**
 * What a kind's Print button does now: print it, print only the ones that didn't (Medusa
 * sends only those unless asked `again`), or print it all `again`.
 */
export function printAction(
  progress: Pick<KindProgress, 'done' | 'left'> | null,
  printer: PrinterName,
): { label: string; again: boolean; primary: boolean } {
  if (!progress || progress.done === 0) return { label: `Print ${AT[printer]}`, again: false, primary: true };
  if (progress.left > 0) {
    const label = progress.left === 1 ? 'Print the 1 that didn’t' : `Print the ${progress.left.toLocaleString('en-US')} that didn’t`;
    return { label, again: false, primary: true };
  }
  return { label: 'Print again', again: true, primary: false };
}

/**
 * Keeps answers in the order they were asked for. Call it as each question is asked; what
 * it gives back says, once its answer is here, whether that's news: false when a question
 * asked later has answered already, so a slow answer never replaces a newer one, while
 * answers that are only slow still show.
 */
export function inOrder(): () => () => boolean {
  let asked = 0;
  let shown = 0;
  return () => {
    const mine = ++asked;
    return () => {
      if (mine < shown) return false;
      shown = mine;
      return true;
    };
  };
}

/**
 * A run's kinds of label, as print rows: how many stickers, at which printer, the last
 * time each printed, and what its button does. A kind with nothing to print has no row.
 * A run from a Medusa that doesn't send `progress` or `prints` yet reads from its counts.
 * A run marked printed by hand still offers a kind no printer here was sent, but not as the
 * thing to do next.
 */
export function printRows(
  run: { price_labels: number; tags: number; printed_at?: string | null; prints?: RunPrint[] | null; progress?: KindProgress[] | null },
  answer: PrintersAnswer,
): {
  kind: 'price' | 'tag';
  count: number;
  /** Stickers no print has sent yet. */
  left: number;
  printer: PrinterName;
  last: RunPrint | null;
  status: PrinterStatus | undefined;
  action: ReturnType<typeof printAction>;
}[] {
  // Medusa lists a run's prints oldest first.
  const prints = run.prints ?? [];
  return (['price', 'tag'] as const)
    .map((kind) => {
      const printer = printerOf(kind);
      const last = prints.findLast((p) => p.kind === kind) ?? null;
      const progress = run.progress?.find((p) => p.kind === kind) ?? null;
      const count = run.progress ? (progress?.copies ?? 0) : kind === 'price' ? run.price_labels : run.tags;
      // Without progress, a kind that has printed at all reads as printed.
      const does = printAction(progress ?? (last ? { done: 1, left: 0 } : null), printer);
      const action = { ...does, primary: does.primary && !(run.printed_at && !last) };
      const left = progress ? progress.left : last ? 0 : count;
      return { kind, count, left, printer, last, status: answer.printers.find((p) => p.name === printer), action };
    })
    .filter((r) => r.count > 0);
}
