/**
 * Ordering from Best in its dealer portal, in a headless browser, the way a dealer does by hand.
 * Best has no "order" button: a dealer builds a quote in the Shopping Cart (ship-to, the PO
 * number, then each item, its cover and who it's for), and the quote becomes an order when it's
 * released to Best's sales rep. The admin builds the quote as soon as a customer pays; a buyer
 * checks it on the PO page and presses Send to Best, which releases it.
 *
 * Each step takes a Playwright page, so the same code runs in Cloudflare's browser
 * (workers/vendor-orders) and against the stand-in portal the tests serve. Fields are found by
 * the names Best's own forms use; when one is missing the page has changed, and the step stops
 * with what Best showed instead of guessing.
 */
import { BEST_PORTAL } from './best.mjs';
import { PortalError } from './session.mjs';

/** Where Best delivers the store's orders: the Roswell warehouse, Best's ship-to 0001. */
export const BEST_SHIP_TO = '0001';

const STEP_TIMEOUT_MS = 30_000;

/**
 * Best's cart asks what kind of piece each item is (its productType). The kind comes from the
 * category Best's own catalog files the item under, as Medusa loaded it. Only kinds seen working
 * on Best's form are here: Chairs as CH (C10HB, Dec 21 2026). Anything else is never guessed;
 * the line waits with a plain message until its kind is checked and added.
 */
export const BEST_PRODUCT_TYPES = Object.freeze({ Chairs: 'CH' });

export const bestProductType = (category) => (category && Object.hasOwn(BEST_PRODUCT_TYPES, category) ? BEST_PRODUCT_TYPES[category] : null);

/** What goes in Best's Cust P.O. box on each line: our PO and the line's place on it, so a line is never added twice. */
export const linePo = (display, position) => `${display}-${position}`;

const escape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when `text` holds `value` as a whole value: PO-0007-1 is not in "PO-0007-10". */
export const holdsWhole = (text, value) => new RegExp(`(?:^|[^\\w-])${escape(value)}(?![\\w-])`).test(String(text ?? ''));

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/**
 * The sidemark for Best's Tag For box, which holds `max` characters: the customer's name is
 * shortened before the receipt number is, so the carton can always be matched to its sale.
 */
export function fitSidemark(sidemark, max) {
  const text = squash(sidemark);
  if (text.length <= max) return text;
  const match = /^(.*?),?\s*(receipt \S+)$/.exec(text);
  if (!match) return text.slice(0, max);
  const [, name, receipt] = match;
  if (receipt.length > max) return receipt.replace(/^receipt /, '').slice(0, max);
  const room = max - receipt.length - 2;
  return room > 0 && name ? `${name.slice(0, room).trim()}, ${receipt}` : receipt;
}

/** Best turned this one line down; the rest of the PO goes on. */
export class LineRejected extends PortalError {}

/** A release Best may or may not have taken: nobody can tell from here. */
export class ReleaseUnsure extends PortalError {}

/** The words on the page, for a message when a step finds something it didn't expect. */
async function said(page) {
  const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  // Best puts its own messages in red near the top: the first line that isn't the menu.
  const message = lines.find((l) => /not|invalid|error|required|unable|cannot|discontinued/i.test(l));
  return message ? squash(message).slice(0, 200).replace(/[.!]?$/, '.') : 'a page the admin doesn’t recognize.';
}

async function needField(page, selector, what) {
  const field = page.locator(selector).first();
  if (!(await field.count())) throw new PortalError(`Best’s portal didn’t show ${what}. It said: ${await said(page)}`);
  return field;
}

/** How many characters a box on Best's form takes: its maxlength, or `fallback` when it has none. */
async function roomIn(field, fallback) {
  const max = (await field.count()) ? Number(await field.getAttribute('maxlength').catch(() => null)) : NaN;
  return Number.isInteger(max) && max > 0 ? max : fallback;
}

/** Signs in with the dealer login saved on Admin > Vendors. Best uppercases both itself. */
export async function signInToBest(page, { username, password }, base = BEST_PORTAL) {
  await page.goto(`${base}dealerLogon.do?action=initial`, { timeout: STEP_TIMEOUT_MS });
  await (await needField(page, '[name="userid_login"]', 'its sign-in form')).fill(String(username).toUpperCase());
  await page.locator('[name="password"]').first().fill(String(password).toUpperCase());
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="submit"]').first().click()]);
  if (!/logoff\.do/i.test(await page.content())) throw new PortalError('Best didn’t accept the saved username and password.');
}

/** The store's customer number at Best, as the Shopping Cart shows it. */
async function customerNumber(page, base) {
  await page.goto(`${base}shop.do?option=initial`, { timeout: STEP_TIMEOUT_MS });
  const field = page.locator('[name="customerNumber"]').first();
  // Checked first: a locator waits for its element, and Best's cart may show the number only as text.
  const fromField = (await field.count()) ? await field.inputValue().catch(() => '') : '';
  if (/^\d+$/.test(fromField)) return fromField;
  const text = await page.evaluate(() => document.body?.innerText ?? '');
  const match = /Cust(?:omer)?(?: Number)?\s*:?\s*(\d{3,})/i.exec(text);
  if (!match) throw new PortalError(`Best’s Shopping Cart didn’t show the store’s customer number. It said: ${await said(page)}`);
  return match[1];
}

/** Every quote in the store's cart: its number and the words on its row. `open` also lists that quote's lines. */
async function quotesInCart(page, base, customer, open) {
  await page.goto(`${base}viewCart.do?id=${customer}&option=initial&quoteNumber=${open ?? ''}`, { timeout: STEP_TIMEOUT_MS });
  return page.evaluate(() =>
    [...document.querySelectorAll('input[name="selectQuote"]')].map((radio) => ({
      number: radio.value,
      text: radio.closest('tr')?.innerText ?? '',
    })),
  );
}

/** The quote whose description is this PO number and nothing else, when there is one. */
const describedAs = (quotes, display) =>
  quotes
    .filter((q) => squash(q.text.replace(q.number, '')) === display)
    .map((q) => q.number)
    .sort()
    .at(-1) ?? null;

/** Starts a quote for the ship-to, described and Cust PO'd with our PO number; answers its number. */
async function startQuote(page, base, customer, { shipTo, display, notes }) {
  await page.goto(`${base}shop.do?option=initial`, { timeout: STEP_TIMEOUT_MS });
  const box = await needField(page, '[name="sentShipto"]', 'the ship-to box in its Shopping Cart');
  await box.fill(shipTo);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), box.press('Enter')]);
  const desc = await needField(page, '[name="quoteDesc"]', 'a new quote');
  // The description is how a quote is found again after a build that died, so it must fit whole.
  if (display.length > (await roomIn(desc, 30))) throw new PortalError(`${display} is too long for the description on Best’s quote.`);
  await desc.fill(display);
  const po = page.locator('[name="customerPo"]').first();
  await po.fill(display.slice(0, await roomIn(po, 20)));
  if (notes) {
    const box = page.locator('[name="notes"]').first();
    await box.fill(squash(notes).slice(0, await roomIn(box, 240)));
  }
  const add = page.locator('input[type="button"][value="Add"], input[type="submit"][value="Add"], button:has-text("Add")').first();
  if (!(await add.count())) throw new PortalError(`Best’s new quote had no Add button. It said: ${await said(page)}`);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), add.click()]);
  const quote = describedAs(await quotesInCart(page, base, customer), display);
  if (!quote) throw new PortalError(`Best took the new quote but it isn’t in the cart under ${display}.`);
  return quote;
}

/** The lines on one quote, each with Best's line number and the words Best shows for it (its Cust P.O. box among them). */
export async function quoteLines(page, { customer, quote }, base = BEST_PORTAL) {
  await quotesInCart(page, base, customer, quote);
  return page.evaluate((quoteNumber) =>
    [...document.querySelectorAll('a[href*="updateCart.do?option=edit"]')]
      .filter((a) => a.getAttribute('href').includes(`quoteNumber=${quoteNumber}`))
      .map((a) => {
        const row = a.closest('tr');
        const next = row?.nextElementSibling;
        return {
          sku: a.textContent.trim().split(/\s+/)[0],
          line: /lineNumber=(\d+)/.exec(a.getAttribute('href'))?.[1] ?? null,
          // Best may put a line's Cust P.O. on a row of its own under it, never on the next line's row.
          text: [row?.innerText, next && !next.querySelector('a[href*="updateCart.do?option=edit"], input[name="selectQuote"]') ? next.innerText : null]
            .filter(Boolean)
            .join(' '),
        };
      }),
    quote,
  );
}

/** Takes every line marked `mark` off the quote, as the cart's Remove link does. Answers how many went. */
async function removeMarked(page, base, { customer, quote }, mark) {
  let removed = 0;
  // Best may number the lines again after each one goes, so the cart is read again every time.
  for (let tries = 0; tries < 10; tries++) {
    const line = (await quoteLines(page, { customer, quote }, base)).find((l) => holdsWhole(l.text, mark));
    if (!line) return removed;
    await page.goto(`${base}viewCart.do?option=delete&item=${encodeURIComponent(line.sku)}&line=${line.line}&quoteNumber=${quote}`, { timeout: STEP_TIMEOUT_MS });
    removed++;
  }
  throw new PortalError(`Best kept showing ${mark} on quote ${quote} after Remove.`);
}

/** Adds one item to the quote: the piece, then its cover, then who it's for. Answers Best's price. */
async function addLine(page, base, { customer, shipTo, quote }, line) {
  const piece = `${line.sku}${line.cover ? ` in cover ${line.cover}` : ''}`;
  const turnedDown = async () => new LineRejected(`Best turned down ${piece}: ${await said(page)}`);
  await page.goto(`${base}updateCart.do?option=add&id=${customer}&orderMaintType=1&shipTo=${shipTo}&productType=${line.type}&quoteTypeSelect=FG`, {
    timeout: STEP_TIMEOUT_MS,
  });
  let quoteBox = await needField(page, 'select[name="quoteNumber"]', 'which quote to add to');
  if ((await quoteBox.inputValue()) !== quote) {
    // Best may load the form again for the quote picked: wait for that, if it comes, before typing.
    const reload = page.waitForNavigation({ timeout: 3_000 }).catch(() => null);
    await quoteBox.selectOption(quote).catch(() => null);
    await reload;
    quoteBox = await needField(page, 'select[name="quoteNumber"]', 'which quote to add to');
    if ((await quoteBox.inputValue()) !== quote) throw new PortalError(`Best’s Add form wouldn’t pick quote ${quote}.`);
  }
  await (await needField(page, '[name="itemQty"]', 'the quantity box')).fill(String(line.quantity));
  await page.locator('[name="itemNumber"]').first().fill(line.sku);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="continueButton"]').first().click()]);
  if (await page.locator('[name="fabricNumber"]').count()) {
    if (!line.cover) throw new LineRejected(`Best asks for a cover for ${line.sku}. Type the cover number on its line, then update Best’s cart.`);
    await page.locator('[name="fabricNumber"]').first().fill(line.cover);
    await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="continueButton"]').first().click()]);
  }
  if (!(await page.locator('[name="tagFor"]').count())) throw await turnedDown();
  const text = await page.evaluate(() => document.body?.innerText ?? '');
  const price = /Price:\s*([\d,]+(?:\.\d+)?)/.exec(text)?.[1];
  const tag = page.locator('[name="tagFor"]').first();
  await tag.fill(fitSidemark(line.sidemark, await roomIn(tag, 30)));
  const custPo = page.locator('[name="custPO"]').first();
  if (line.po.length > (await roomIn(custPo, 20))) throw new PortalError(`${line.po} is too long for Best’s Cust P.O. box.`);
  await custPo.fill(line.po);
  if (line.notes) {
    const notes = page.locator('textarea[name="notes"]').first();
    const room = await roomIn(notes, 240);
    const words = squash(line.notes);
    if (words.length > room) {
      throw new LineRejected(`The note for ${line.sku} is ${words.length} characters, and Best’s notes box takes ${room}. Shorten it on the sale, then update Best’s cart.`);
    }
    await notes.fill(words);
  }
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="updateButton"]').first().click()]);
  const after = await page.evaluate(() => document.body?.innerText ?? '');
  if (!after.includes(line.sku)) throw await turnedDown();
  return price ? Math.round(Number(price.replace(/,/g, '')) * 100) : null;
}

/**
 * Brings a PO's Best quote in line with the PO, starting the quote when there isn't one. Lines
 * in `remove` come off (a line the PO dropped, or the old copy of one that changed), then each
 * line in `lines` goes on. A line is known on the quote by its mark in the Cust P.O. box (our PO
 * and the line's place on it): one already marked is taken off before it goes on again, so
 * building again after a build that died never doubles a line. When `quote` is null, a quote
 * described as exactly this PO is used before a new one is started, for the same reason.
 *
 * Best turning down one line is recorded against that line and the rest go on; only sign-in,
 * connection or page trouble stops the build. Each step is reported as it goes, so a build that
 * stops partway still leaves a record of what it did.
 * @param {any} page Playwright's Page: Cloudflare's in the worker, Microsoft's in the tests
 * @param {{ quote: string | null, display: string, shipTo?: string, notes?: string,
 *   remove?: { id: string, position: number }[],
 *   lines: { id: string, position: number, sku: string, type: string, quantity: number, cover: string | null, sidemark: string | null, notes?: string | null }[] }} order
 * @param {{ onQuote?: (quote: string) => void, onAdded?: (added: { id: string, best_price_cents: number | null }) => void,
 *   onRemoved?: (id: string) => void, onRejected?: (rejected: { id: string, error: string }) => void }} [progress]
 */
export async function buildBestQuote(page, order, progress = {}, base = BEST_PORTAL) {
  const { onQuote = () => {}, onAdded = () => {}, onRemoved = () => {}, onRejected = () => {} } = progress;
  const shipTo = order.shipTo ?? BEST_SHIP_TO;
  const customer = await customerNumber(page, base);
  const there = await quotesInCart(page, base, customer);
  let quote = order.quote;
  if (quote) {
    if (!there.some((q) => q.number === quote)) throw new PortalError(`Quote ${quote} isn’t in Best’s cart any more. It may have been released or deleted by hand.`);
  } else {
    quote = describedAs(there, order.display) ?? (await startQuote(page, base, customer, { shipTo, display: order.display, notes: order.notes }));
  }
  onQuote(quote);
  const result = { quote, customer, added: [], removed: [], rejected: [] };
  for (const gone of order.remove ?? []) {
    await removeMarked(page, base, { customer, quote }, linePo(order.display, gone.position));
    result.removed.push(gone.id);
    onRemoved(gone.id);
  }
  for (const line of order.lines) {
    const po = linePo(order.display, line.position);
    await removeMarked(page, base, { customer, quote }, po);
    try {
      const done = { id: line.id, best_price_cents: await addLine(page, base, { customer, shipTo, quote }, { ...line, po }) };
      result.added.push(done);
      onAdded(done);
    } catch (err) {
      if (!(err instanceof LineRejected)) throw err;
      const rejected = { id: line.id, error: err.message };
      result.rejected.push(rejected);
      onRejected(rejected);
    }
  }
  return result;
}

/** Whether the cart page says this quote was released, as Best words it ("Quote 2970159 released"). */
const saysReleased = (text, quote) => new RegExp(`Quote\\s+${escape(quote)}\\s+released`, 'i').test(text);

/**
 * Releases the quote to Best's sales rep, which is what turns it into an order. Answers who it
 * went to. When Best's answer doesn't say, the cart is read again: a quote Best says it released
 * was released; one still in the cart wasn't. Anything else is a ReleaseUnsure, and the PO page
 * asks the buyer to check with Best before sending again.
 */
export async function releaseBestQuote(page, { quote }, base = BEST_PORTAL) {
  const customer = await customerNumber(page, base);
  const there = await quotesInCart(page, base, customer, quote);
  if (!there.some((q) => q.number === quote)) {
    // A release whose answer was lost earlier: the cart still says so.
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    if (saysReleased(text, quote)) return { quote, released_to: /released to ([^\n]+)/i.exec(text)?.[1]?.trim() || 'Best’s sales rep' };
    throw new ReleaseUnsure(`Quote ${quote} isn’t in Best’s cart, and Best doesn’t say it released it. Check Best’s cart or call Best before you send it again.`);
  }
  await page.locator(`input[name="selectQuote"][value="${quote}"]`).first().check();
  const rep = await needField(page, 'select[name="salesRep"]', 'who to release it to');
  const repName = (await rep.locator('option:checked').textContent())?.trim() || 'Best’s sales rep';
  page.once('dialog', (dialog) => dialog.accept());
  const release = await needField(page, 'input[value="Rel to SalesRep"]', 'its Rel to SalesRep button');
  // From the click on, a failure can't say whether Best took it: look again before saying anything.
  const answered = await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), release.click()]).then(
    () => true,
    () => false,
  );
  if (answered && saysReleased(await page.evaluate(() => document.body?.innerText ?? ''), quote)) return { quote, released_to: repName };
  try {
    const after = await quotesInCart(page, base, customer);
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    if (saysReleased(text, quote)) return { quote, released_to: repName };
    if (after.some((q) => q.number === quote)) throw new PortalError(`Best didn’t release quote ${quote}; it’s still in the cart. Try Send again.`);
  } catch (err) {
    if (err instanceof PortalError) throw err;
  }
  throw new ReleaseUnsure(`Best didn’t answer clearly whether it released quote ${quote}. Check Best’s cart or call Best before you send it again.`);
}

/** Deletes a quote that was never released, as its Delete Quote button does. A quote already gone from the cart is fine, unless Best says it released it. */
export async function deleteBestQuote(page, { quote, shipTo = BEST_SHIP_TO }, base = BEST_PORTAL) {
  const customer = await customerNumber(page, base);
  if (!(await quotesInCart(page, base, customer)).some((q) => q.number === quote)) {
    if (saysReleased(await page.evaluate(() => document.body?.innerText ?? ''), quote)) {
      throw new PortalError(`Best says quote ${quote} was released, so it’s an order at Best now. Call Best to cancel it.`);
    }
    return { quote, deleted: true, already: true };
  }
  await page.goto(`${base}webQuote.do?option=initial&process=quoteMaint&customerNumber=${customer}&shipto=${shipTo}&maintQuoteNumber=${quote}`, {
    timeout: STEP_TIMEOUT_MS,
  });
  page.once('dialog', (dialog) => dialog.accept());
  const remove = await needField(page, '[name="deleteQuoteButton"]', `quote ${quote}`);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), remove.click()]);
  const left = await quotesInCart(page, base, customer);
  if (left.some((q) => q.number === quote)) throw new PortalError(`Best still shows quote ${quote} after Delete Quote.`);
  return { quote, deleted: true };
}
