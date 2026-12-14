# Order-emails worker

Receives vendor and Faire order confirmations, shipping notices, and delivery updates sent to `orders@sunnyandranney.com` via Cloudflare Email Routing, parses the headers and body (including Gmail/Outlook forwards and outgoing CC'd orders), and posts them to Medusa's `/admin/purchasing/order-emails/ingest`.

When `FORWARD_TO_EMAIL` is set, the worker forwards the email first so a Medusa outage or missing secret never drops a vendor confirmation.

## Cloudflare setup

1. Deploy the worker:
   ```sh
   npm run deploy:order-emails
   ```
2. Set its Cloudflare secrets (never commit keys to local files):
   ```sh
   npx wrangler secret put MEDUSA_BACKEND_URL --config workers/order-emails/wrangler.toml
   npx wrangler secret put MEDUSA_ADMIN_KEY --config workers/order-emails/wrangler.toml
   npx wrangler secret put FORWARD_TO_EMAIL --config workers/order-emails/wrangler.toml
   ```
3. In Cloudflare Dashboard -> **Email** -> **Email Routing** -> **Routing rules**:
   - Create a custom address `orders@sunnyandranney.com`.
   - Set **Action** to **Send to a Worker** and choose `sunny-and-ranney-order-emails`.

## Automatic tracking from the buyer's mailbox

So confirmations are tracked automatically without forwarding each one by hand:

1. In Gmail (or Google Workspace), open **Settings -> Forwarding and POP/IMAP** and add `orders@sunnyandranney.com` as a verified forwarding address (Cloudflare forwards the verification email to `FORWARD_TO_EMAIL`).
2. Add a mail filter matching:
   - **From:** `faire.com OR jofran.com OR fourhands.com OR sarolifestyle.com` (add vendor domains as needed), OR
   - **Has the words:** `("order confirmation" OR "shipment confirmation" OR "your faire order" OR "expected delivery" OR "PO-")`
   - **Action:** Forward it to `orders@sunnyandranney.com`.
3. Buyers can also CC `orders@sunnyandranney.com` when emailing a vendor directly, or forward any individual email to `orders@sunnyandranney.com`.

## Testing end to end

1. Tail worker logs in one terminal:
   ```sh
   npx wrangler tail sunny-and-ranney-order-emails
   ```
2. Forward a Faire or vendor order confirmation to `orders@sunnyandranney.com`.
3. Confirm it appears on `https://admin.sunnyandranney.com/admin/buying/order-emails/` with its vendor, confirmation #, approximate delivery date, and parsed items compared against the open PO (or flagged as **Not in system yet**).
