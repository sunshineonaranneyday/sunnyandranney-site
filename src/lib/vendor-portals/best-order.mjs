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

/** Best's cart asks what kind of piece each item is; the item number's first letter says. */
export function bestProductType(sku) {
  const first = String(sku ?? '').trim().toUpperCase()[0];
  if (first === 'C') return 'CH';
  if (first === 'R') return 'RC';
  if (first === 'G') return 'CL';
  return 'ST';
}

/** What goes in Best's Cust P.O. box on each line: our PO and the line's place on it, so a line is never added twice. */
export const linePo = (display, position) => `${display}-${position}`;

/** Text boxes on Best's forms are short: keep what fits. */
const fit = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The words on the page, for a message when a step finds something it didn't expect. */
async function said(page) {
  const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  // Best puts its own messages in red near the top: the first line that isn't the menu.
  const message = lines.find((l) => /not|invalid|error|required|unable|cannot|discontinued/i.test(l));
  return message ? fit(message, 200) : 'a page the admin doesn’t recognize';
}

async function needField(page, selector, what) {
  const field = page.locator(selector).first();
  if (!(await field.count())) throw new PortalError(`Best’s portal didn’t show ${what}. It said: ${await said(page)}.`);
  return field;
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
  const fromField = await page.locator('[name="customerNumber"]').first().inputValue().catch(() => '');
  if (/^\d+$/.test(fromField)) return fromField;
  const text = await page.evaluate(() => document.body?.innerText ?? '');
  const match = /Cust(?:omer)?(?: Number)?\s*:?\s*(\d{3,})/i.exec(text);
  if (!match) throw new PortalError(`Best’s Shopping Cart didn’t show the store’s customer number. It said: ${await said(page)}.`);
  return match[1];
}

/** Every quote in the cart for this ship-to: its number and description. */
async function quotesInCart(page, base, customer, _shipTo, open) {
  await page.goto(`${base}viewCart.do?id=${customer}&option=initial&quoteNumber=${open ?? ''}`, { timeout: STEP_TIMEOUT_MS });
  return page.evaluate(() =>
    [...document.querySelectorAll('input[name="selectQuote"]')].map((radio) => ({
      number: radio.value,
      text: radio.closest('tr')?.innerText ?? '',
    })),
  );
}

/** Starts a quote for the ship-to, described and Cust PO'd with our PO number; answers its number. */
async function startQuote(page, base, customer, { shipTo, display, notes }) {
  await page.goto(`${base}shop.do?option=initial`, { timeout: STEP_TIMEOUT_MS });
  const box = await needField(page, '[name="sentShipto"]', 'the ship-to box in its Shopping Cart');
  await box.fill(shipTo);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), box.press('Enter')]);
  await (await needField(page, '[name="quoteDesc"]', 'a new quote')).fill(fit(display, 30));
  await page.locator('[name="customerPo"]').first().fill(fit(display, 20));
  if (notes) await page.locator('[name="notes"]').first().fill(fit(notes, 240));
  const add = page.locator('input[type="button"][value="Add"], input[type="submit"][value="Add"], button:has-text("Add")').first();
  if (!(await add.count())) throw new PortalError(`Best’s new quote had no Add button. It said: ${await said(page)}.`);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), add.click()]);
  const ours = (await quotesInCart(page, base, customer, shipTo)).filter((q) => q.text.includes(display));
  if (!ours.length) throw new PortalError(`Best took the new quote but it isn’t in the cart under ${display}.`);
  return ours.map((q) => q.number).sort().at(-1);
}

/** The lines on one quote, each with the Cust P.O. box Best shows for it. */
export async function quoteLines(page, { customer, shipTo = BEST_SHIP_TO, quote }, base = BEST_PORTAL) {
  await quotesInCart(page, base, customer, shipTo, quote);
  return page.evaluate((quoteNumber) =>
    [...document.querySelectorAll('a[href*="updateCart.do?option=edit"]')]
      .filter((a) => a.getAttribute('href').includes(`quoteNumber=${quoteNumber}`))
      .map((a) => {
        const row = a.closest('tr');
        return {
          sku: a.textContent.trim().split(/\s+/)[0],
          line: /lineNumber=(\d+)/.exec(a.getAttribute('href'))?.[1] ?? null,
          text: [row?.innerText, row?.nextElementSibling?.innerText].filter(Boolean).join(' '),
        };
      }),
    quote,
  );
}

/** Adds one item to the quote: the piece, then its cover, then who it's for. Answers Best's price. */
async function addLine(page, base, { customer, shipTo, quote }, line) {
  const type = bestProductType(line.sku);
  await page.goto(`${base}updateCart.do?option=add&id=${customer}&orderMaintType=1&shipTo=${shipTo}&productType=${type}&quoteTypeSelect=FG`, {
    timeout: STEP_TIMEOUT_MS,
  });
  const quoteBox = await needField(page, 'select[name="quoteNumber"]', 'which quote to add to');
  if ((await quoteBox.inputValue()) !== quote) {
    await Promise.all([page.waitForLoadState('domcontentloaded'), quoteBox.selectOption(quote)]);
  }
  await (await needField(page, '[name="itemQty"]', 'the quantity box')).fill(String(line.quantity));
  await page.locator('[name="itemNumber"]').first().fill(line.sku);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="continueButton"]').first().click()]);
  if (await page.locator('[name="fabricNumber"]').count()) {
    if (!line.cover) throw new PortalError(`Best asks for a cover for ${line.sku}, and this line has none.`);
    await page.locator('[name="fabricNumber"]').first().fill(line.cover);
    await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="continueButton"]').first().click()]);
  }
  await needField(page, '[name="tagFor"]', `${line.sku}${line.cover ? ` in cover ${line.cover}` : ''}`);
  const text = await page.evaluate(() => document.body?.innerText ?? '');
  const price = /Price:\s*([\d,]+(?:\.\d+)?)/.exec(text)?.[1];
  await page.locator('[name="tagFor"]').first().fill(fit(line.sidemark, 30));
  await page.locator('[name="custPO"]').first().fill(fit(line.po, 20));
  if (line.notes) await page.locator('textarea[name="notes"]').first().fill(fit(line.notes, 240));
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), page.locator('[name="updateButton"]').first().click()]);
  const after = await page.evaluate(() => document.body?.innerText ?? '');
  if (!after.includes(line.sku)) throw new PortalError(`Best didn’t confirm ${line.sku} went on the quote. It said: ${await said(page)}.`);
  return price ? Math.round(Number(price.replace(/,/g, '')) * 100) : null;
}

/**
 * Puts a PO's lines on its Best quote, starting the quote when there isn't one. A line already
 * on the quote (its Cust P.O. box names our PO and line) is left alone, so building again after
 * a failure never doubles a line. Each line added is reported as it goes, so one that fails
 * partway still leaves a record of what made it in.
 * @param {any} page Playwright's Page: Cloudflare's in the worker, Microsoft's in the tests
 * @param {{ quote: string | null, display: string, shipTo?: string, notes?: string,
 *   lines: { id: string, position: number, sku: string, quantity: number, cover: string | null, sidemark: string | null, notes?: string | null }[] }} order
 * @param {{ onQuote?: (quote: string) => void, onAdded?: (added: { id: string, best_price_cents: number | null, quote: string }) => void }} [progress]
 */
export async function buildBestQuote(page, order, { onQuote = () => {}, onAdded = () => {} } = {}, base = BEST_PORTAL) {
  const shipTo = order.shipTo ?? BEST_SHIP_TO;
  const customer = await customerNumber(page, base);
  let quote = order.quote;
  if (quote) {
    const there = await quotesInCart(page, base, customer, shipTo);
    if (!there.some((q) => q.number === quote)) throw new PortalError(`Quote ${quote} isn’t in Best’s cart any more. It may have been released or deleted by hand.`);
  } else {
    quote = await startQuote(page, base, customer, { shipTo, display: order.display, notes: order.notes });
  }
  onQuote(quote);
  const alreadyThere = await quoteLines(page, { customer, shipTo, quote }, base);
  const added = [];
  for (const line of order.lines) {
    const po = linePo(order.display, line.position);
    if (alreadyThere.some((l) => l.text.includes(po))) {
      added.push({ id: line.id, best_price_cents: null, quote, already: true });
      continue;
    }
    const best = await addLine(page, base, { customer, shipTo, quote }, { ...line, po, notes: line.notes });
    const done = { id: line.id, best_price_cents: best, quote };
    added.push(done);
    onAdded(done);
  }
  return { quote, customer, added };
}

/** Releases the quote to Best's sales rep, which is what turns it into an order. Answers who it went to. */
export async function releaseBestQuote(page, { quote, shipTo = BEST_SHIP_TO }, base = BEST_PORTAL) {
  const customer = await customerNumber(page, base);
  const there = await quotesInCart(page, base, customer, shipTo, quote);
  if (!there.some((q) => q.number === quote)) throw new PortalError(`Quote ${quote} isn’t in Best’s cart. It may already have been released.`);
  await page.locator(`input[name="selectQuote"][value="${quote}"]`).first().check();
  const rep = await needField(page, 'select[name="salesRep"]', 'who to release it to');
  const repName = (await rep.locator('option:checked').textContent())?.trim() || 'Best’s sales rep';
  page.once('dialog', (dialog) => dialog.accept());
  const release = await needField(page, 'input[value="Rel to SalesRep"]', 'its Rel to SalesRep button');
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), release.click()]);
  const text = await page.evaluate(() => document.body?.innerText ?? '');
  if (!new RegExp(`Quote\\s+${quote}\\s+released`, 'i').test(text)) {
    throw new PortalError(`Best didn’t say quote ${quote} was released. It said: ${await said(page)}.`);
  }
  return { quote, released_to: repName };
}

/** Deletes a quote that was never released, as its Delete Quote button does. */
export async function deleteBestQuote(page, { quote, shipTo = BEST_SHIP_TO }, base = BEST_PORTAL) {
  const customer = await customerNumber(page, base);
  await page.goto(`${base}webQuote.do?option=initial&process=quoteMaint&customerNumber=${customer}&shipto=${shipTo}&maintQuoteNumber=${quote}`, {
    timeout: STEP_TIMEOUT_MS,
  });
  page.once('dialog', (dialog) => dialog.accept());
  const remove = await needField(page, '[name="deleteQuoteButton"]', `quote ${quote}`);
  await Promise.all([page.waitForNavigation({ timeout: STEP_TIMEOUT_MS }), remove.click()]);
  const left = await quotesInCart(page, base, customer, shipTo);
  if (left.some((q) => q.number === quote)) throw new PortalError(`Best still shows quote ${quote} after Delete Quote.`);
  return { quote, deleted: true };
}
