CREATE UNIQUE INDEX IF NOT EXISTS seat_allocations_event_email
    ON seat_allocations (event_id, lower(participant COLLATE "C"))
    WHERE position('@' IN participant) > 0;

ALTER TABLE seat_allocations ADD COLUMN IF NOT EXISTS booker_id text;
UPDATE seat_allocations a SET booker_id = g.booker_id
FROM registration_groups g
WHERE a.booker_id IS NULL AND a.event_id = g.event_id AND a.allocation_key = g.id::text;
