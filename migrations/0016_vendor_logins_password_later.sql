-- A vendor's portal username can be saved before its password: the usernames come in from
-- the team's spreadsheet, and a manager types each password on Admin > Vendors. A row with
-- no password shows "Needs password" there, and the vendor checker skips it.
-- SQLite can't drop NOT NULL in place, so the table is rebuilt with its rows.
-- Run once against the remote database: npx wrangler d1 execute sunnyandranney-db --remote --file migrations/0016_vendor_logins_password_later.sql

CREATE TABLE vendor_logins_next (
  vendor_id TEXT PRIMARY KEY,
  vendor_name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_sealed TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
INSERT INTO vendor_logins_next SELECT vendor_id, vendor_name, username, password_sealed, updated_at, updated_by FROM vendor_logins;
DROP TABLE vendor_logins;
ALTER TABLE vendor_logins_next RENAME TO vendor_logins;
