-- Module: booking
-- The Idempotency-Key of the scan that checked the ticket in, so the same scan sent again can be told apart from a
-- second use of the ticket. NULL until then. It is only ever read through its ticket, so it needs no index.
ALTER TABLE tickets
    ADD COLUMN idempotency_key VARCHAR(64);
