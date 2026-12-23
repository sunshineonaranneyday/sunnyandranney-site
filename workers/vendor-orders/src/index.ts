/**
 * Orders from vendors' dealer portals in Cloudflare's headless browser, for the admin. The admin
 * (src/lib/vendor-portals/orders.mjs) calls it over its service binding with the dealer login it
 * keeps sealed, for one visit; the login is never stored or logged here. Best is the one portal
 * so far: bring a PO's quote in Best's cart in line with the PO, release it to Best's sales rep,
 * or delete it.
 */
import { launch, type BrowserWorker, type Page } from '@cloudflare/playwright';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { ReleaseUnsure, buildBestQuote, deleteBestQuote, releaseBestQuote, signInToBest } from '../../../src/lib/vendor-portals/best-order.mjs';
import { PortalError } from '../../../src/lib/vendor-portals/session.mjs';

interface Env {
  BROWSER: BrowserWorker;
}

type Login = { username: string; password: string };
type Answer<T> = { ok: true; result: T } | { ok: false; error: string; portal: boolean; unsure?: boolean };

export default class VendorOrders extends WorkerEntrypoint<Env> {
  async fetch(): Promise<Response> {
    return new Response('Not here', { status: 404 });
  }

  private async visit<T>(login: Login, task: (page: Page) => Promise<T>): Promise<Answer<T>> {
    const browser = await launch(this.env.BROWSER);
    try {
      const page = await browser.newPage();
      await signInToBest(page, login);
      return { ok: true, result: await task(page) };
    } catch (err) {
      // Best's own words go back to the buyer; anything else is logged here, never with the login.
      if (err instanceof ReleaseUnsure) return { ok: false, error: err.message, portal: true, unsure: true };
      if (err instanceof PortalError) return { ok: false, error: err.message, portal: true };
      console.error('vendor-orders: Best visit failed', err instanceof Error ? err.stack : err);
      return { ok: false, error: 'Best’s portal couldn’t be reached. Try again in a minute.', portal: false };
    } finally {
      await browser.close();
    }
  }

  bestQuote(login: Login, order: Parameters<typeof buildBestQuote>[1]) {
    const progress = {
      quote: null as string | null,
      added: [] as { id: string; best_price_cents: number | null }[],
      removed: [] as string[],
      rejected: [] as { id: string; error: string }[],
    };
    return this.visit(login, (page) =>
      buildBestQuote(page, order, {
        onQuote: (quote) => (progress.quote = quote),
        onAdded: (line) => void progress.added.push(line),
        onRemoved: (id) => void progress.removed.push(id),
        onRejected: (line) => void progress.rejected.push(line),
      }),
    ).then((answer) =>
      // A build that stops partway still says which quote it used and what it did there.
      answer.ok ? answer : { ...answer, ...progress },
    );
  }

  bestRelease(login: Login, quote: string) {
    return this.visit(login, (page) => releaseBestQuote(page, { quote })).then((answer) =>
      // Lost between the click and Best's answer: nobody can say whether it went.
      answer.ok || answer.portal ? answer : { ...answer, unsure: true },
    );
  }

  bestDelete(login: Login, quote: string) {
    return this.visit(login, (page) => deleteBestQuote(page, { quote }));
  }
}
