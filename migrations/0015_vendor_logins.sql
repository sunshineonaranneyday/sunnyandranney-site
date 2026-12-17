-- Each vendor's dealer portal login, typed in by a manager on Admin > Vendors, kept for the
-- vendor checker that will sign in to read prices, stock and photos. The password is sealed
-- with VENDOR_LOGIN_KEY (src/lib/vendor-logins.mjs) and never sent back to a browser.
-- vendor_id is the Medusa vendor's id; the name is kept so a row still says whose it is,
-- and is refreshed whenever the vendor is saved.
-- Run once against the remote database: npx wrangler d1 execute sunnyandranney-db --remote --file migrations/0015_vendor_logins.sql

CREATE TABLE IF NOT EXISTS vendor_logins (
  vendor_id TEXT PRIMARY KEY,
  vendor_name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_sealed TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
