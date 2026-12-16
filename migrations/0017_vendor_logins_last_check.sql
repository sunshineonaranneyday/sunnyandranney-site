-- How each vendor's last portal check went (Test login or the nightly run), so Admin > Vendors
-- can say when the register stopped hearing from a portal: a changed password, a page Best
-- reworded, or Medusa refusing the lists. Never holds anything from the login.
-- Run once against the remote database: npx wrangler d1 execute sunnyandranney-db --remote --file migrations/0017_vendor_logins_last_check.sql

ALTER TABLE vendor_logins ADD COLUMN checked_at TEXT;
ALTER TABLE vendor_logins ADD COLUMN check_ok INTEGER;
ALTER TABLE vendor_logins ADD COLUMN check_note TEXT;
