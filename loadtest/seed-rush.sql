-- Added to seed.sql for the rush (loadtest/run.sh rush): the event's real limit of tickets per customer, and a past of
-- orders, so that no query is measured on empty tables.
--   psql -v history=200000 -f seed-rush.sql
\set ON_ERROR_STOP on
BEGIN;

-- the default of an event; seed.sql raises it for the profiles whose customers book without end
UPDATE events SET max_tickets_per_user = 4;

-- Old orders nobody paid, spread over the customers and the 50 events: cancelled, so they hold no stock and count
-- against no limit. Their codes start with zeros, which no code the application makes ever does.
INSERT INTO orders (user_id, event_id, source, status, total_amount, expires_at, order_code, created_at, updated_at)
SELECT u.id, e.id, 'BOOKING', 'CANCELLED', 400000, now() - interval '20 days', 'ORDER_' || lpad(n::text, 13, '0'),
       now() - interval '21 days', now() - interval '20 days'
FROM generate_series(1, :history) AS n
         JOIN users u ON u.public_id = ('00000000-0000-4000-8000-' || lpad((1 + n % (SELECT count(*) - 1 FROM users))::text, 12, '0'))::uuid
         JOIN events e ON e.public_id = ('00000000-0000-4000-9000-' || lpad((1 + n % 50)::text, 12, '0'))::uuid;

INSERT INTO order_items (order_id, zone_id, quantity, unit_price)
SELECT o.id, z.id, 1 + (o.id % 4)::int, z.price
FROM orders o
         JOIN ticket_zones z ON z.event_id = o.event_id AND z.name = 'Standing'
WHERE o.status = 'CANCELLED';

COMMIT;
ANALYZE;
