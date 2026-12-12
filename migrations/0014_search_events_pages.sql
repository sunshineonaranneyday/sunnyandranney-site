-- Site search: how many help pages a search showed (the Visit page for "delivery"), kept
-- apart from the pieces it found. A search that found no piece but showed a page answered
-- the shopper, so the admin's Found nothing leaves it out. Rows from before this are NULL.
-- Run once, by hand (see migrations/0013): ALTER TABLE can't be run twice.

ALTER TABLE search_events ADD COLUMN pages INTEGER;
