-- Who is working on a PO's dealer cart right now, so two builds (or a build and a send) never
-- run at once, and the lines Best turned down, each with Best's reason.
-- status gains: sending (a buyer pressed Send), unsure (a release with no clear answer) and
-- deleted (the quote was taken out of Best's cart when the PO was cancelled or ordered another way).
-- Run once against the remote database, after 0018: npx wrangler d1 execute sunnyandranney-db --remote --file migrations/0019_vendor_portal_claims.sql

ALTER TABLE vendor_portal_orders ADD COLUMN claim TEXT;
-- [{ "id": PO line id, "error": what Best or the admin said }]
ALTER TABLE vendor_portal_orders ADD COLUMN rejected TEXT NOT NULL DEFAULT '[]';
