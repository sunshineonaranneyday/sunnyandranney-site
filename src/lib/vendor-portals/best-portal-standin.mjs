/**
 * A stand-in for Best's dealer cart, for tests: the same pages, form names and buttons the real
 * portal showed on Dec 21 2026 (Shopping Cart, Quote Entry, Add Chair, View Cart), kept in
 * memory. Nothing here reaches Best.
 */
import { createServer } from 'node:http';

const CUSTOMER = '12388';

const page = (title, body) =>
  `<!doctype html><html><head><title>${title}</title></head><body><a href="logoff.do?type=DL">LOG OFF</a>${body}<p>BEST CHAIRS HOME</p></body></html>`;

const PRICES = { C10HB: '394.000', C10DW: '394.000', S45E: '899.000' };
const COVERS = new Set(['20222', '22911', '23007']);

export function startBestStandin({ username = 'DEALER', password = 'SECRET' } = {}) {
  // `drop` makes the stand-in do a step and then cut the connection, as a visit that dies would:
  // 'add' (the new quote's Add) or 'release'. Each is used once.
  const state = { signedIn: false, nextQuote: 2970200, quotes: new Map(), released: [], pending: null, last: null, drop: new Set() };

  const quoteRows = (open) =>
    [...state.quotes.values()]
      .map((q) => {
        const lines =
          q.number === open
            ? q.lines
                .map(
                  (l, i) => `<tr><td><a href="updateCart.do?option=edit&id=${CUSTOMER}&lineNumber=${String(i + 1).padStart(3, '0')}&quoteNumber=${q.number}">${l.sku} CHAIR</a><br>${l.tagFor}</td><td>${l.fabric}</td><td>${l.qty}</td><td>${PRICES[l.sku]}</td><td>SUNNY2024<br>${l.custPO}</td></tr>`,
                )
                .join('')
            : '';
        return `<tr><td><input type="radio" name="selectQuote" value="${q.number}"></td><td>${q.number} ${q.desc}</td></tr>${lines}`;
      })
      .join('');

  const cart = (open, message = '') =>
    page(
      'View Shopping Cart',
      `<h1>SHOPPING CART ITEMS</h1><p>${message}</p><p>Customer Number: ${CUSTOMER}</p>${
        state.released.length ? `<p>Last quote released: Quote ${state.released.at(-1)} released to HOWARD, JAMIE</p>` : ''
      }<form method="post" action="viewCart.do?option=release"><table>${quoteRows(open)}</table>
      <input type="hidden" name="quoteNumber" value="${open ?? ''}">
      <input type="button" value="Rel to SalesRep" onclick="if (confirm('Release?')) this.form.submit()">
      <select name="salesRep"><option value="JHOWARD" selected>HOWARD, JAMIE</option></select></form>`,
    );

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = '';
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    const send = (html) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(html);
    };
    const cut = (step) => state.drop.delete(step) && (res.destroy(), true);
    const path = url.pathname.replace(/^\/bcservice\//, '');
    const option = url.searchParams.get('option');

    if (path === 'dealerLogon.do' && req.method === 'GET') {
      return send(
        page('Sign in', `<form method="post" action="dealerLogon.do"><input name="userid_login"><input name="password" type="password"><input type="submit" name="submit" value="Login"></form>`).replace(
          '<a href="logoff.do?type=DL">LOG OFF</a>',
          '',
        ),
      );
    }
    if (path === 'dealerLogon.do') {
      state.signedIn = form.get('userid_login') === username && form.get('password') === password;
      return send(state.signedIn ? page('News', '<h1>Current Dealer News</h1>') : '<form><input name="userid_login"></form>');
    }
    if (!state.signedIn) return send('<form><input name="userid_login"></form>');

    if (path === 'shop.do') {
      return send(
        page('View Shopping Cart', `<p>Cust ${CUSTOMER} SUNSHINE ON A RANNEY DAY</p><form method="post" action="webQuote.do?option=new"><input type="text" name="sentShipto"></form>`),
      );
    }
    if (path === 'webQuote.do' && option === 'new') {
      const number = String(state.nextQuote++);
      state.pending = { number, shipTo: form.get('sentShipto') };
      return send(
        page(
          'Web Quote Entry/Maintenance',
          `<form method="post" action="webQuote.do?option=add">Quote Number/Desc: ${number} <input name="quoteDesc" maxlength="30"><input name="customerPo" maxlength="20"><textarea name="notes"></textarea><input type="button" value="Add" onclick="this.form.submit()"></form>`,
        ),
      );
    }
    if (path === 'webQuote.do' && option === 'add') {
      const q = { number: state.pending.number, desc: form.get('quoteDesc'), po: form.get('customerPo'), lines: [] };
      state.quotes.set(q.number, q);
      if (cut('add')) return;
      return send(cart(q.number));
    }
    if (path === 'webQuote.do' && option === 'initial') {
      const number = url.searchParams.get('maintQuoteNumber');
      return send(
        page(
          'Web Quote Entry/Maintenance',
          `<form method="post" action="webQuote.do?option=delete&q=${number}"><input type="button" name="deleteQuoteButton" value="Delete Quote" onclick="if (confirm('Delete?')) this.form.submit()"></form>`,
        ),
      );
    }
    if (path === 'webQuote.do' && option === 'delete') {
      state.quotes.delete(url.searchParams.get('q'));
      return send(cart(null, 'Quote deleted.'));
    }
    if (path === 'viewCart.do' && option === 'release') {
      const number = form.get('selectQuote');
      // A quote that isn't in the cart (one already released) can't be released again.
      if (state.quotes.delete(number)) state.released.push(number);
      if (cut('release')) return;
      return send(cart(null, `Quote ${number} released`));
    }
    if (path === 'viewCart.do' && option === 'delete') {
      const q = state.quotes.get(url.searchParams.get('quoteNumber'));
      const at = Number(url.searchParams.get('line')) - 1;
      if (q?.lines[at]?.sku === url.searchParams.get('item')) q.lines.splice(at, 1);
      return send(cart(q?.number ?? null));
    }
    if (path === 'viewCart.do') return send(cart(url.searchParams.get('quoteNumber')));

    if (path === 'updateCart.do' && option === 'add') {
      // Like Best's, picking another quote loads the form again for it.
      const picked = url.searchParams.get('quoteNumber');
      state.productType = url.searchParams.get('productType');
      const options = [...state.quotes.values()]
        .map((q) => `<option value="${q.number}"${q.number === picked ? ' selected' : ''}>${q.number}-${q.desc}</option>`)
        .join('');
      const again = `location.href = 'updateCart.do?option=add&productType=${state.productType}&quoteNumber=' + this.value`;
      return send(
        page(
          'Update Shopping Cart',
          `<form method="post" action="updateCart.do?option=item"><select name="quoteNumber" onchange="${again}">${options}</select><input name="itemQty"><input name="itemNumber"><input type="button" name="continueButton" value="Continue" onclick="this.form.submit()"></form>`,
        ),
      );
    }
    if (path === 'updateCart.do' && option === 'item') {
      const sku = form.get('itemNumber');
      if (!PRICES[sku]) return send(page('Update Shopping Cart', `<p>Item ${sku} is not valid</p>`));
      state.last = { quote: form.get('quoteNumber'), qty: form.get('itemQty'), sku, productType: state.productType };
      return send(
        page('Update Shopping Cart', `<p>Item#: ${sku}</p><form method="post" action="updateCart.do?option=fabric"><input name="fabricNumber"><input type="button" name="continueButton" value="Continue" onclick="this.form.submit()"></form>`),
      );
    }
    if (path === 'updateCart.do' && option === 'fabric') {
      const fabric = form.get('fabricNumber');
      if (!COVERS.has(fabric)) return send(page('Update Shopping Cart', `<p>Fabric ${fabric} is invalid for this item</p>`));
      state.last.fabric = fabric;
      return send(
        page(
          'Update Shopping Cart',
          `<p>Item#: ${state.last.sku} Fabric: ${fabric}</p><form method="post" action="updateCart.do?option=update"><input name="tagFor" maxlength="30"><input name="custPO" maxlength="20"><input name="custSKU"><p>Price: ${PRICES[state.last.sku]}</p><textarea name="notes" maxlength="240"></textarea><input type="button" name="updateButton" value="Update Cart" onclick="this.form.submit()"></form>`,
        ),
      );
    }
    if (path === 'updateCart.do' && option === 'update') {
      const { quote, ...line } = state.last;
      state.quotes.get(quote).lines.push({ ...line, tagFor: form.get('tagFor'), custPO: form.get('custPO'), notes: form.get('notes') ?? '' });
      return send(page('Update Shopping Cart', `<p>Last product entered</p><p>Item: ${line.sku} Qty: ${line.qty} Fabric: ${line.fabric}</p>`));
    }
    res.writeHead(404);
    res.end('not here');
  });

  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ base: `http://127.0.0.1:${port}/bcservice/`, state, close: () => new Promise((r) => {
          server.close(r);
          server.closeAllConnections();
        }) });
    }),
  );
}
