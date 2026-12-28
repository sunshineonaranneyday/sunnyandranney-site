-- Each PO the admin puts in a vendor's dealer cart (Best: a quote), so the PO page shows the
-- quote, Best's price for each line and whether a buyer has released it. One row per PO.
-- Run once against the remote database: npx wrangler d1 execute sunnyandranney-db --remote --file migrations/0018_vendor_portal_orders.sql

CREATE TABLE IF NOT EXISTS vendor_portal_orders (
  purchase_order_id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL,
  -- building | in_cart | failed | released
  status TEXT NOT NULL,
  quote_number TEXT,
  -- [{ "id": PO line id, "best_price_cents": number | null }], the lines on the quote
  lines TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  released_to TEXT,
  released_by TEXT,
  released_at TEXT,
  updated_at TEXT NOT NULL
);
