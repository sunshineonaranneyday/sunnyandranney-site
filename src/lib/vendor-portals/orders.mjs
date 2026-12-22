/**
 * Orders placed in a vendor's dealer portal instead of by email. For Best: when a customer pays
 * for a special order, Medusa puts it on Best's draft PO and tells the admin, which builds that
 * PO as a quote in Best's cart (the item, the cover, who it's for). A buyer checks the quote on
 * the PO page and presses Send to Best, which releases it to Best's sales rep: that is the
 * order, and the PO is marked ordered with Best's quote number.
 *
 * The parts that reach outside (Medusa, the saved login, the browser worker) are passed in, so
 * the tests stand them in. Each PO's state is one row in vendor_portal_orders.
 */

/** Vendors whose orders go in through their dealer portal, by title code, and what the PO page calls the step. */
const PORTAL_ORDERING = {
  BHF: { name: 'Best', cart: 'Best’s cart', send: 'Send to Best' },
};

export const ordersInPortal = (code) => Boolean(code && Object.hasOwn(PORTAL_ORDERING, code));
export const portalOrdering = (code) => (ordersInPortal(code) ? PORTAL_ORDERING[code] : null);

/** A build that hasn't said anything in this long has died; the next one may start over. */
export const BUILD_STALE_MS = 5 * 60 * 1000;

export async function readPortalOrder(db, poId) {
  const row = await db.prepare('SELECT * FROM vendor_portal_orders WHERE purchase_order_id = ?').bind(String(poId)).first();
  return row ? { ...row, lines: JSON.parse(row.lines || '[]') } : null;
}

async function save(db, row, now) {
  await db
    .prepare(
      `INSERT INTO vendor_portal_orders (purchase_order_id, vendor_id, status, quote_number, lines, note, released_to, released_by, released_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (purchase_order_id) DO UPDATE SET vendor_id = excluded.vendor_id, status = excluded.status,
         quote_number = excluded.quote_number, lines = excluded.lines, note = excluded.note, released_to = excluded.released_to,
         released_by = excluded.released_by, released_at = excluded.released_at, updated_at = excluded.updated_at`,
    )
    .bind(
      row.purchase_order_id,
      row.vendor_id,
      row.status,
      row.quote_number ?? null,
      JSON.stringify(row.lines ?? []),
      row.note ?? null,
      row.released_to ?? null,
      row.released_by ?? null,
      row.released_at ?? null,
      now.toISOString(),
    )
    .run();
  return { ...row, updated_at: now.toISOString() };
}

const wanted = (order) => order.lines.filter((l) => l.quantity > 0);

/**
 * Puts every line of the PO that isn't on its quote yet into the vendor's cart. Safe to call
 * again at any time: lines already there are skipped, and a sale that lands while a build runs
 * is picked up before it finishes.
 * @param {D1Database} db
 * @param {string} poId
 * @param {{ readOrder: (id: string) => Promise<any>, login: (vendorId: string) => Promise<{ username: string, password: string } | null>,
 *   cart: { bestQuote: Function } }} parts
 */
export async function buildPortalOrder(db, poId, parts, now = () => new Date()) {
  let row = await readPortalOrder(db, poId);
  for (let round = 0; round < 3; round++) {
    const order = await parts.readOrder(poId);
    const po = order.purchase_order;
    if (!ordersInPortal(po.vendor.code)) return { skipped: `${po.vendor.name} isn’t ordered through its dealer portal.` };
    if (po.status !== 'draft') return { skipped: `${po.display_number} isn’t a draft.`, row };
    if (row?.status === 'released') return { skipped: `${po.display_number} was already sent.`, row };
    if (round === 0 && row?.status === 'building' && now() - new Date(row.updated_at) < BUILD_STALE_MS) {
      return { busy: true, row };
    }
    const onQuote = new Set((row?.lines ?? []).map((l) => l.id));
    const toSend = wanted(order).filter((l) => !onQuote.has(l.id));
    if (!toSend.length) {
      if (row && row.status !== 'in_cart' && row.quote_number) row = await save(db, { ...row, status: 'in_cart', note: null }, now());
      return { row };
    }
    const base = { purchase_order_id: po.id, vendor_id: po.vendor.id, quote_number: row?.quote_number ?? null, lines: row?.lines ?? [] };
    const noItem = toSend.find((l) => !l.vendor_sku);
    if (noItem) {
      row = await save(db, { ...base, status: 'failed', note: `${noItem.title} has no ${portalOrdering(po.vendor.code).name} item number. Fix the line, then Build again.` }, now());
      return { row };
    }
    const login = await parts.login(po.vendor.id);
    if (!login) {
      row = await save(db, { ...base, status: 'failed', note: `Save ${portalOrdering(po.vendor.code).name}’s dealer password on Admin > Vendors, then Build again.` }, now());
      return { row };
    }
    row = await save(db, { ...base, status: 'building', note: null }, now());
    const answer = await parts.cart.bestQuote(login, {
      quote: base.quote_number,
      display: po.display_number,
      lines: toSend.map((l) => ({ id: l.id, position: l.position, sku: l.vendor_sku, quantity: l.quantity, cover: l.cover, sidemark: l.sidemark, notes: l.note ?? null })),
    });
    const got = answer.ok ? answer.result : answer;
    const lines = [...base.lines, ...(got.added ?? []).map((a) => ({ id: a.id, best_price_cents: a.best_price_cents ?? null }))];
    row = await save(
      db,
      { ...base, quote_number: got.quote ?? base.quote_number, lines, status: answer.ok ? 'in_cart' : 'failed', note: answer.ok ? null : answer.error },
      now(),
    );
    if (!answer.ok) return { row };
  }
  return { row };
}

/**
 * The buyer's Send: releases the quote to the vendor's sales rep and marks the PO ordered with
 * the quote number. Only a quote that holds every line of the PO is sent.
 * @param {{ readOrder: Function, login: Function, cart: { bestRelease: Function },
 *   markOrdered: (poId: string, confirmation: string, by: string) => Promise<void> }} parts
 */
export async function sendPortalOrder(db, poId, by, parts, now = () => new Date()) {
  const order = await parts.readOrder(poId);
  const po = order.purchase_order;
  const row = await readPortalOrder(db, poId);
  if (!ordersInPortal(po.vendor.code)) return { ok: false, error: `${po.vendor.name} isn’t ordered through its dealer portal.` };
  if (po.status !== 'draft') return { ok: false, error: `${po.display_number} isn’t a draft any more.` };
  if (!row?.quote_number || row.status === 'building') return { ok: false, error: `${po.display_number} isn’t in ${portalOrdering(po.vendor.code).cart} yet. Build it first.` };
  const onQuote = new Set(row.lines.map((l) => l.id));
  const missing = wanted(order).filter((l) => !onQuote.has(l.id));
  if (missing.length) return { ok: false, error: `${missing.length} line${missing.length === 1 ? ' isn’t' : 's aren’t'} on the quote yet. Build it again first.` };
  const vendor = portalOrdering(po.vendor.code).name;
  const login = await parts.login(po.vendor.id);
  if (!login) return { ok: false, error: `Save ${vendor}’s dealer password on Admin > Vendors first.` };
  const answer = await parts.cart.bestRelease(login, row.quote_number);
  if (!answer.ok) {
    await save(db, { ...row, note: answer.error }, now());
    return { ok: false, error: answer.error };
  }
  // Released at Best: from here it's ordered, even if Medusa needs a second try to say so.
  const released = await save(
    db,
    { ...row, status: 'released', note: null, released_to: answer.result.released_to, released_by: by, released_at: now().toISOString() },
    now(),
  );
  try {
    await parts.markOrdered(poId, `${vendor} quote ${row.quote_number}`, by);
  } catch (err) {
    const error = `${vendor} has it: quote ${row.quote_number} went to ${answer.result.released_to}. The PO couldn’t be marked ordered (${err instanceof Error ? err.message : err}), so press Ordered another way.`;
    await save(db, { ...released, note: error }, now());
    return { ok: false, error, row: released };
  }
  return { ok: true, row: released };
}
