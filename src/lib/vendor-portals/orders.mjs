/**
 * Orders placed in a vendor's dealer portal instead of by email. For Best: when a customer pays
 * for a special order (or for a store item that has to come from Best), Medusa puts it on Best's
 * draft PO and tells the admin, which builds that PO as a quote in Best's cart (the item, the
 * cover, who it's for). A buyer checks the quote on the PO page and presses Send to Best, which
 * releases it to Best's sales rep: that is the order, and the PO is marked ordered with Best's
 * quote number.
 *
 * The quote is kept in step with the PO. Each line's entry records exactly what was sent for it
 * (item, kind, quantity, cover, sidemark, note), so a line changed or dropped after the build is
 * taken off Best's quote and, if still wanted, put on again. Nothing is sent while the two differ.
 *
 * One row per PO in vendor_portal_orders. Whoever works on a PO's cart (a build, a send, a
 * delete) first claims the row with one conditional write, and every later write is conditional
 * on still holding that claim, so two sales landing at once, or a sale landing during a send,
 * can't start a second quote or overwrite a release.
 *
 * The parts that reach outside (Medusa, the saved login, the browser worker) are passed in, so
 * the tests stand them in.
 */
import { bestProductType, linePo } from './best-order.mjs';

export { withCover } from './cover-words.mjs';

/** Vendors whose orders go in through their dealer portal, by title code, and what the PO page calls each step. */
const PORTAL_ORDERING = {
  BHF: { name: 'Best', cart: 'Best’s cart', send: 'Send to Best', sending: 'Sending to Best…', building: 'Working in Best’s cart…' },
};

export const ordersInPortal = (code) => Boolean(code && Object.hasOwn(PORTAL_ORDERING, code));
export const portalOrdering = (code) => (ordersInPortal(code) ? PORTAL_ORDERING[code] : null);

/** A build or send that hasn't finished in this long has died; the row may be claimed again. */
export const CLAIM_STALE_MS = 10 * 60 * 1000;

export async function readPortalOrder(db, poId) {
  const row = await db.prepare('SELECT * FROM vendor_portal_orders WHERE purchase_order_id = ?').bind(String(poId)).first();
  return row ? { ...row, lines: JSON.parse(row.lines || '[]'), rejected: JSON.parse(row.rejected || '[]') } : null;
}

/** POs whose cart needs a buyer: a build that failed or a send nobody can be sure of. For the Purchase orders list. */
export async function cartsNeedingABuyer(db) {
  const { results } = await db
    .prepare("SELECT purchase_order_id, status, quote_number, note FROM vendor_portal_orders WHERE status IN ('failed', 'unsure') OR (status = 'released' AND note IS NOT NULL)")
    .all();
  return results;
}

/** Whether a build or send is running on the row right now (claimed and not yet stale). */
export const workingOn = (row, now = new Date()) =>
  Boolean(row && (row.status === 'building' || row.status === 'sending') && now - new Date(row.updated_at) < CLAIM_STALE_MS);

/**
 * Claims the row for a build, send or delete: one conditional write that only one caller can
 * win. Answers the claimed row, or null when someone else got there first.
 */
async function claimRow(db, row, po, status, now) {
  const claim = crypto.randomUUID();
  const at = now.toISOString();
  if (!row) {
    const done = await db
      .prepare(
        `INSERT INTO vendor_portal_orders (purchase_order_id, vendor_id, status, lines, rejected, claim, updated_at)
         VALUES (?, ?, ?, '[]', '[]', ?, ?) ON CONFLICT (purchase_order_id) DO NOTHING`,
      )
      .bind(po.id, po.vendor.id, status, claim, at)
      .run();
    if (!done.meta.changes) return null;
    return { purchase_order_id: po.id, vendor_id: po.vendor.id, status, quote_number: null, lines: [], rejected: [], note: null, claim, updated_at: at };
  }
  const done = await db
    .prepare(
      `UPDATE vendor_portal_orders SET status = ?, claim = ?, updated_at = ?
       WHERE purchase_order_id = ? AND status = ? AND updated_at = ? AND claim IS ?`,
    )
    .bind(status, claim, at, row.purchase_order_id, row.status, row.updated_at, row.claim ?? null)
    .run();
  return done.meta.changes ? { ...row, status, claim, updated_at: at } : null;
}

/** Writes the row and lets go of the claim, only while it's still ours. Answers the row, or null if the claim was lost. */
async function saveClaimed(db, row, now) {
  const at = now.toISOString();
  const done = await db
    .prepare(
      `UPDATE vendor_portal_orders SET status = ?, quote_number = ?, lines = ?, rejected = ?, note = ?, released_to = ?, released_by = ?,
         released_at = ?, claim = NULL, updated_at = ?
       WHERE purchase_order_id = ? AND claim = ?`,
    )
    .bind(
      row.status,
      row.quote_number ?? null,
      JSON.stringify(row.lines ?? []),
      JSON.stringify(row.rejected ?? []),
      row.note ?? null,
      row.released_to ?? null,
      row.released_by ?? null,
      row.released_at ?? null,
      at,
      row.purchase_order_id,
      row.claim,
    )
    .run();
  return done.meta.changes ? { ...row, claim: null, updated_at: at } : null;
}

/** A note on a released row (one is never claimed again), only while it's still released. */
async function noteReleased(db, poId, note, now) {
  await db
    .prepare("UPDATE vendor_portal_orders SET note = ?, updated_at = ? WHERE purchase_order_id = ? AND status = 'released'")
    .bind(note, now.toISOString(), poId)
    .run();
}

/** What a PO line asks the vendor for. A line on the quote whose spec differs from this is out of step. */
export function lineSpec(line) {
  return {
    position: line.position,
    sku: line.vendor_sku?.trim() || null,
    type: bestProductType(line.category),
    quantity: line.quantity,
    cover: line.cover || null,
    sidemark: line.sidemark || null,
    notes: line.note || null,
  };
}

const specKey = (spec) => JSON.stringify([spec?.position, spec?.sku, spec?.type, spec?.quantity, spec?.cover, spec?.sidemark, spec?.notes]);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why a line can't go in the cart as it stands, worded for the buyer, or null. */
function lineProblem(line, spec, display, ordering) {
  if (!spec.sku) return `${line.title} has no ${ordering.name} item number. Fix the line, then update ${ordering.cart}.`;
  if (!spec.type) {
    const filed = line.category ? `filed under ${line.category}` : 'not filed under any kind of piece';
    return (
      `${line.title} is ${filed} in ${ordering.name}’s catalog, and the admin only knows how ${ordering.cart} takes Chairs so far. ` +
      `Add it yourself in ${ordering.cart}, on the quote named ${display}, with ${linePo(display, line.position)} in its Cust P.O. box, then press Added by hand.`
    );
  }
  return null;
}

/**
 * What it takes to bring the quote in line with the PO: lines to put on (new ones, and changed
 * ones again), lines to take off (dropped ones, and the old copy of changed ones), and lines
 * that can't go as they stand.
 */
export function planFor(order, row, ordering = portalOrdering(order.purchase_order.vendor.code)) {
  const display = order.purchase_order.display_number;
  const sent = new Map((row?.lines ?? []).map((l) => [l.id, l]));
  const wanted = order.lines.filter((l) => l.quantity > 0);
  const plan = { add: [], remove: [], problems: [], changed: 0 };
  for (const line of wanted) {
    const spec = lineSpec(line);
    const on = sent.get(line.id);
    if (on && specKey(on.sent) === specKey(spec)) continue;
    if (on) {
      plan.remove.push({ id: line.id, position: on.sent?.position ?? line.position });
      plan.changed++;
    }
    const problem = lineProblem(line, spec, display, ordering);
    if (problem) plan.problems.push({ id: line.id, error: problem, spec });
    else plan.add.push({ line, spec });
  }
  const ids = new Set(wanted.map((l) => l.id));
  for (const on of sent.values()) if (!ids.has(on.id)) plan.remove.push({ id: on.id, position: on.sent?.position });
  return plan;
}

/**
 * Each wanted PO line as the cart has it: `on` the quote (with the vendor's price), `changed`
 * since it went on, `add` (not on yet), `rejected` by the vendor or a `problem` the admin can't
 * send, each with why.
 */
export function lineStates(order, row) {
  const plan = planFor(order, row);
  const states = new Map();
  const on = new Map((row?.lines ?? []).map((l) => [l.id, l]));
  const rejected = new Map((row?.rejected ?? []).map((r) => [r.id, r]));
  const problems = new Map(plan.problems.map((p) => [p.id, p]));
  const adding = new Map(plan.add.map((a) => [a.line.id, a]));
  for (const line of order.lines) {
    if (line.quantity <= 0) continue;
    const sent = on.get(line.id);
    const turnedDown = rejected.get(line.id);
    if (problems.has(line.id)) states.set(line.id, { state: 'problem', error: problems.get(line.id).error });
    else if (adding.has(line.id) && turnedDown && specKey(turnedDown.spec) === specKey(adding.get(line.id).spec)) states.set(line.id, { state: 'rejected', error: turnedDown.error });
    else if (adding.has(line.id)) states.set(line.id, { state: sent ? 'changed' : 'add' });
    else if (sent) states.set(line.id, { state: 'on', best_price_cents: sent.best_price_cents ?? null, by_hand: Boolean(sent.by_hand) });
  }
  return { states, dropped: plan.remove.length - plan.changed };
}

/** The row's status once nothing is running: failed when something is wrong, else in the cart. */
const restingStatus = (rejected, note) => (rejected.length || note ? 'failed' : 'in_cart');

const unreachable = (ordering) => `${ordering.name}’s portal couldn’t be reached. Try again in a minute.`;

/**
 * Brings the vendor's cart in line with the PO: puts on lines that aren't there, takes off ones
 * the PO dropped, and redoes ones that changed. Safe to call again at any time; a sale that
 * lands while a build runs is picked up before it finishes.
 * @param {D1Database} db
 * @param {string} poId
 * @param {{ readOrder: (id: string) => Promise<any>, login: (vendorId: string) => Promise<{ username: string, password: string } | null>,
 *   cart: { bestQuote: Function } }} parts
 */
export async function buildPortalOrder(db, poId, parts, now = () => new Date()) {
  // Lines the vendor turned down in this call, by what was sent: not tried again until they change.
  const tried = new Set();
  const triedKey = (id, spec) => `${id}:${specKey(spec)}`;
  let row = null;
  for (let round = 0; round < 3; round++) {
    const order = await parts.readOrder(poId);
    const po = order.purchase_order;
    const ordering = portalOrdering(po.vendor.code);
    if (!ordering) return { skipped: `${po.vendor.name} isn’t ordered through its dealer portal.` };
    row = await readPortalOrder(db, poId);
    if (po.status !== 'draft') return { skipped: `${po.display_number} isn’t a draft.`, row };
    if (workingOn(row, now())) return { busy: true, row };
    if (row?.status === 'released') return { skipped: `${po.display_number} was already sent.`, row };
    if (row?.status === 'unsure' || row?.status === 'sending') {
      return { skipped: `${ordering.name} may already have quote ${row.quote_number} as an order. Check ${ordering.cart} before changing it.`, row };
    }
    const plan = planFor(order, row, ordering);
    const toAdd = plan.add.filter((a) => !tried.has(triedKey(a.line.id, a.spec)));
    const rejected = [
      ...plan.problems,
      // What the vendor said in an earlier round of this call stands until the line changes.
      ...(row?.rejected ?? []).filter((r) => plan.add.some((a) => a.line.id === r.id && tried.has(triedKey(r.id, a.spec)))),
    ];
    if (!toAdd.length && !plan.remove.length) {
      // Nothing for the browser: record why any line is waiting, and settle a stale or failed row.
      const status = row?.quote_number || rejected.length ? restingStatus(rejected, null) : null;
      if (status && (!row || row.status !== status || row.note || JSON.stringify(row.rejected) !== JSON.stringify(rejected))) {
        const claimed = await claimRow(db, row, po, 'building', now());
        if (!claimed) return { busy: true, row: await readPortalOrder(db, poId) };
        row = (await saveClaimed(db, { ...claimed, status, note: null, rejected }, now())) ?? (await readPortalOrder(db, poId));
      }
      return { row };
    }
    const claimed = await claimRow(db, row, po, 'building', now());
    if (!claimed) return { busy: true, row: await readPortalOrder(db, poId) };
    const login = await parts.login(po.vendor.id);
    if (!login) {
      row = await saveClaimed(db, { ...claimed, status: 'failed', rejected, note: `Save ${ordering.name}’s dealer password on Admin > Vendors, then update ${ordering.cart}.` }, now());
      return { row };
    }
    const specs = new Map(toAdd.map((a) => [a.line.id, a.spec]));
    const answer = await parts.cart
      .bestQuote(login, {
        quote: claimed.quote_number ?? null,
        display: po.display_number,
        remove: plan.remove,
        lines: toAdd.map(({ line, spec }) => ({ id: line.id, ...spec })),
      })
      .catch((err) => {
        console.error('vendor-orders: the browser worker call failed', err instanceof Error ? err.stack : err);
        return { ok: false, error: unreachable(ordering), portal: false };
      });
    const got = answer.ok ? answer.result : answer;
    const removed = new Set(got.removed ?? []);
    const added = (got.added ?? []).filter((a) => specs.has(a.id));
    const addedIds = new Set(added.map((a) => a.id));
    const lines = [
      ...claimed.lines.filter((l) => !removed.has(l.id) && !addedIds.has(l.id)),
      ...added.map((a) => ({ id: a.id, best_price_cents: a.best_price_cents ?? null, sent: specs.get(a.id) })),
    ];
    for (const r of got.rejected ?? []) {
      if (!specs.has(r.id)) continue;
      tried.add(triedKey(r.id, specs.get(r.id)));
      rejected.push({ id: r.id, error: r.error, spec: specs.get(r.id) });
    }
    const note = answer.ok ? null : answer.error;
    row = await saveClaimed(db, { ...claimed, quote_number: got.quote ?? claimed.quote_number ?? null, lines, rejected, status: restingStatus(rejected, note), note }, now());
    if (!row) return { busy: true, row: await readPortalOrder(db, poId) };
    if (!answer.ok) return { row };
  }
  return { row };
}

/** Why the quote can't be sent as it stands, or null when it matches the PO. */
function outOfStep(order, row, ordering) {
  const plan = planFor(order, row, ordering);
  const waiting = plan.add.length + plan.problems.length;
  const off = plan.remove.length - plan.changed;
  if (!waiting && !off) return null;
  const parts = [
    waiting && `${plural(waiting, 'line')} of the PO ${waiting === 1 ? 'isn’t' : 'aren’t'} on it as the PO has ${waiting === 1 ? 'it' : 'them'}`,
    off && `${plural(off, 'line')} the PO dropped ${off === 1 ? 'is' : 'are'} still on it`,
  ].filter(Boolean);
  return `Quote ${row.quote_number} doesn’t match the PO yet: ${parts.join(', and ')}. Update ${ordering.cart} first.`;
}

/** Marks the PO ordered with the quote it went on, for only the lines on that quote. */
async function markReleased(db, row, po, by, parts, ordering, now) {
  try {
    const answer = await parts.markOrdered(po.id, `${ordering.name} quote ${row.quote_number}`, by, row.lines.map((l) => l.id));
    if (row.note) await noteReleased(db, po.id, null, now());
    return { ok: true, row: { ...row, note: null }, moved: answer?.moved ?? [] };
  } catch (err) {
    const error = `${ordering.name} has it: quote ${row.quote_number} went to ${row.released_to}. The PO couldn’t be marked ordered (${err instanceof Error ? err.message : err}). Press Mark it ordered to try again.`;
    await noteReleased(db, po.id, error, now());
    return { ok: false, error, saved: true, row: { ...row, note: error } };
  }
}

/**
 * The buyer's Send: releases the quote to the vendor's sales rep and marks the PO ordered with
 * the quote number, for the lines on the quote. Only a quote that matches the PO is sent. A
 * quote already released whose PO couldn't be marked is just marked.
 * @param {{ readOrder: Function, login: Function, cart: { bestRelease: Function },
 *   markOrdered: (poId: string, confirmation: string | null, by: string, onlyLines?: string[]) => Promise<{ moved?: string[] } | void> }} parts
 */
export async function sendPortalOrder(db, poId, by, parts, now = () => new Date()) {
  const order = await parts.readOrder(poId);
  const po = order.purchase_order;
  const ordering = portalOrdering(po.vendor.code);
  if (!ordering) return { ok: false, error: `${po.vendor.name} isn’t ordered through its dealer portal.` };
  if (po.status !== 'draft') return { ok: false, error: `${po.display_number} isn’t a draft any more.` };
  const row = await readPortalOrder(db, poId);
  if (workingOn(row, now())) return { ok: false, error: `${po.display_number} is being ${row.status === 'sending' ? 'sent' : 'built'} right now. Wait for it to finish.` };
  if (row?.status === 'released') return markReleased(db, row, po, by, parts, ordering, now);
  if (!row?.quote_number) return { ok: false, error: `${po.display_number} isn’t in ${ordering.cart} yet. Build it first.` };
  if (row.status === 'failed' && row.note) return { ok: false, error: `${row.note} Update ${ordering.cart} first.` };
  const problem = outOfStep(order, row, ordering);
  if (problem) return { ok: false, error: problem };
  const claimed = await claimRow(db, row, po, 'sending', now());
  if (!claimed) return { ok: false, error: `Someone else is working on ${po.display_number} right now. Wait a minute, then reload.` };
  const login = await parts.login(po.vendor.id);
  if (!login) {
    await saveClaimed(db, { ...claimed, status: row.status === 'in_cart' ? 'in_cart' : 'unsure' }, now());
    return { ok: false, error: `Save ${ordering.name}’s dealer password on Admin > Vendors first.` };
  }
  const answer = await parts.cart.bestRelease(login, claimed.quote_number).catch((err) => {
    console.error('vendor-orders: the browser worker call failed during a release', err instanceof Error ? err.stack : err);
    return { ok: false, unsure: true, portal: false, error: '' };
  });
  if (!answer.ok) {
    // Lost between pressing release and the vendor's answer: it may have it, so the next Send checks first.
    const error =
      answer.unsure && !answer.portal
        ? `${ordering.name} didn’t answer clearly whether it released quote ${claimed.quote_number}. Check ${ordering.cart} or call ${ordering.name} before you send it again. Pressing ${ordering.send} again checks first.`
        : answer.error;
    await saveClaimed(db, { ...claimed, status: answer.unsure ? 'unsure' : 'in_cart', note: error }, now());
    return { ok: false, error, saved: true };
  }
  // Released at the vendor: from here it's ordered, even if Medusa needs a second try to say so.
  const released = await saveClaimed(
    db,
    { ...claimed, status: 'released', note: null, released_to: answer.result.released_to, released_by: by, released_at: now().toISOString() },
    now(),
  );
  return markReleased(db, released ?? (await readPortalOrder(db, poId)), po, by, parts, ordering, now);
}

/**
 * Cancel draft or Ordered another way, for a PO with a quote in the vendor's cart: the quote is
 * deleted there first, so nobody can release it later, then the PO is cancelled or marked
 * ordered. If the delete fails, the PO is left as it is and the buyer is told the quote number.
 * @param {'cancel' | 'ordered'} then
 * @param {{ readOrder: Function, login: Function, cart: { bestDelete: Function },
 *   markOrdered: Function, cancelOrder: (poId: string, by: string) => Promise<void> }} parts
 */
export async function dropPortalOrder(db, poId, by, then, parts, now = () => new Date()) {
  const order = await parts.readOrder(poId);
  const po = order.purchase_order;
  const ordering = portalOrdering(po.vendor.code);
  if (!ordering) return { ok: false, error: `${po.vendor.name} isn’t ordered through its dealer portal.` };
  if (po.status !== 'draft') return { ok: false, error: `${po.display_number} isn’t a draft any more.` };
  const finish = async (extra = {}) => {
    if (then === 'cancel') await parts.cancelOrder(po.id, by);
    else await parts.markOrdered(po.id, null, by);
    return { ok: true, ...extra };
  };
  const row = await readPortalOrder(db, poId);
  if (workingOn(row, now())) return { ok: false, error: `${po.display_number} is being ${row.status === 'sending' ? 'sent' : 'built'} right now. Wait for it to finish.` };
  if (row?.status === 'released') {
    if (then === 'ordered') return markReleased(db, row, po, by, parts, ordering, now);
    return { ok: false, error: `Quote ${row.quote_number} was released to ${ordering.name}, so it’s an order there. Call ${ordering.name} to cancel it first.` };
  }
  if (row?.status === 'unsure' || row?.status === 'sending') {
    // The vendor may have it as an order: a buyer who says it's ordered has checked; a cancel waits until they have.
    if (then === 'ordered') return finish();
    return { ok: false, error: `${ordering.name} may already have quote ${row.quote_number} as an order. Check ${ordering.cart} or call ${ordering.name} first.` };
  }
  if (!row?.quote_number) return finish();
  const claimed = await claimRow(db, row, po, 'building', now());
  if (!claimed) return { ok: false, error: `Someone else is working on ${po.display_number} right now. Wait a minute, then reload.` };
  const quote = claimed.quote_number;
  const login = await parts.login(po.vendor.id);
  const answer = login
    ? await parts.cart.bestDelete(login, quote).catch(() => ({ ok: false, error: unreachable(ordering) }))
    : { ok: false, error: `Save ${ordering.name}’s dealer password on Admin > Vendors first.` };
  if (!answer.ok) {
    await saveClaimed(db, { ...claimed, status: row.status }, now());
    return { ok: false, error: `Quote ${quote} couldn’t be deleted from ${ordering.cart}, so this PO wasn’t changed. ${answer.error} Delete quote ${quote} there yourself, or try again.` };
  }
  await saveClaimed(
    db,
    { ...claimed, status: 'deleted', quote_number: null, lines: [], rejected: [], note: `Quote ${quote} was deleted from ${ordering.cart} on ${now().toISOString().slice(0, 10)}.` },
    now(),
  );
  return finish({ deleted: quote });
}

/**
 * The buyer added a line in the vendor's cart themselves (one the admin doesn't know how to add
 * yet), with its mark in the Cust P.O. box: count it as on the quote, as the PO has it now. If
 * the line changes later, the build takes it off by that mark and adds it again.
 */
export async function markAddedByHand(db, poId, lineId, parts, now = () => new Date()) {
  const order = await parts.readOrder(poId);
  const po = order.purchase_order;
  const ordering = portalOrdering(po.vendor.code);
  if (!ordering) return { ok: false, error: `${po.vendor.name} isn’t ordered through its dealer portal.` };
  if (po.status !== 'draft') return { ok: false, error: `${po.display_number} isn’t a draft any more.` };
  const line = order.lines.find((l) => l.id === lineId && l.quantity > 0);
  if (!line) return { ok: false, error: 'That line isn’t on this PO any more.' };
  const row = await readPortalOrder(db, poId);
  if (workingOn(row, now())) return { ok: false, error: `${po.display_number} is being worked on right now. Wait for it to finish.` };
  if (row && !['in_cart', 'failed', 'deleted'].includes(row.status)) return { ok: false, error: `${po.display_number} was already sent.` };
  const claimed = await claimRow(db, row, po, 'building', now());
  if (!claimed) return { ok: false, error: `Someone else is working on ${po.display_number} right now. Wait a minute, then reload.` };
  const lines = [...claimed.lines.filter((l) => l.id !== lineId), { id: lineId, best_price_cents: null, sent: lineSpec(line), by_hand: true }];
  const rejected = claimed.rejected.filter((r) => r.id !== lineId);
  const saved = await saveClaimed(db, { ...claimed, lines, rejected, status: restingStatus(rejected, null), note: null }, now());
  return saved ? { ok: true, row: saved } : { ok: false, error: 'Someone else changed it at the same moment. Reload and try again.' };
}

/**
 * The PO page's cart box and main button, worked out together from the PO's status and the
 * cart's: what to say, whether it's a problem, and the buyer's next action, if any.
 * @returns {{ text: string, problem: boolean, action: 'build' | 'update' | 'send' | 'mark' | null, busy: boolean }}
 */
export function cartStatus(order, row, now = new Date()) {
  const po = order.purchase_order;
  const ordering = portalOrdering(po.vendor.code);
  const quote = row?.quote_number ? `quote ${row.quote_number}` : null;
  const result = (text, { problem = false, action = null, busy = false } = {}) => ({ text, problem, action, busy });
  const withNote = (text) => (row?.note ? `${text} ${row.note}` : text);
  const released = () => `${quote} went to ${row.released_to} on ${String(row.released_at).slice(0, 10)}.`;

  if (po.status !== 'draft') {
    if (row?.status === 'released') return result(released());
    if (row?.status === 'deleted') return result(row.note ?? 'its quote was deleted.');
    if (quote) return result(`${quote} is still in ${ordering.cart}, not released, but this PO isn’t a draft any more. Delete ${quote} there so it isn’t ordered twice.`, { problem: true });
    return result('this PO wasn’t sent through it.');
  }
  if (workingOn(row, now)) {
    return row.status === 'sending'
      ? result(`sending ${quote} to ${ordering.name} now. This updates when it’s done.`, { busy: true })
      : result(`${quote ? `updating ${quote}` : 'building the quote'} now. This updates when it’s done.`, { busy: true });
  }
  if (row?.status === 'sending' || row?.status === 'unsure') {
    return result(
      row.note ?? `${ordering.name} didn’t answer clearly whether it released ${quote}. Check ${ordering.cart} or call ${ordering.name} before you send it again. Pressing ${ordering.send} again checks first.`,
      { problem: true, action: 'send' },
    );
  }
  if (row?.status === 'released') return result(withNote(`${released()} The PO isn’t marked ordered yet.`), { problem: true, action: 'mark' });
  if (row?.status === 'building') return result(`the last build stopped before it finished. ${quote ? 'Update' : 'Build'} it again.`, { problem: true, action: quote ? 'update' : 'build' });

  const { states, dropped } = lineStates(order, row);
  const count = (state) => [...states.values()].filter((s) => s.state === state).length;
  const [toAdd, changed, turnedDown, byHand] = [count('add'), count('changed'), count('rejected'), count('problem')];
  const noCover = order.lines.filter((l) => l.quantity > 0 && !l.cover && ['add', 'changed'].includes(states.get(l.id)?.state)).length;
  const asks = [noCover && `${plural(noCover, 'line')} ${noCover === 1 ? 'has' : 'have'} no cover yet`, byHand && `${byHand} to add by hand`].filter(Boolean);
  if (!quote) {
    if (!states.size) return result(withNote('nothing to order on this PO yet.'), { problem: Boolean(row?.note && row.status !== 'deleted') });
    const action = toAdd || turnedDown ? 'build' : null;
    const start = row?.status === 'deleted' ? `${row.note} Build it to start a new quote.` : withNote('not built yet.');
    const text = asks.length ? `${start} ${asks.join(', and ')}; see each line.` : start;
    return result(text, { problem: row?.status === 'failed' || Boolean(byHand), action });
  }
  const bits = [
    toAdd && `${toAdd} to add`,
    changed && `${plural(changed, 'line')} changed since ${changed === 1 ? 'it was' : 'they were'} added`,
    dropped > 0 && `${dropped} the PO dropped to take off`,
    turnedDown && `${turnedDown} ${ordering.name} turned down`,
    ...asks,
  ].filter(Boolean);
  if (!bits.length) return result(withNote(`${quote} has every line, not yet sent. Check it in ${ordering.cart}, then press ${ordering.send}.`), { problem: Boolean(row.note), action: 'send' });
  const canUpdate = Boolean(toAdd || changed || dropped > 0 || turnedDown);
  return result(withNote(`${quote} has ${plural(row.lines.length, 'line')}; ${bits.join(', ')}.`), {
    problem: Boolean(turnedDown || byHand || row.status === 'failed'),
    action: canUpdate ? 'update' : null,
  });
}
