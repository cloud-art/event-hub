CREATE TABLE IF NOT EXISTS paid_hold_requests (
    event_id text NOT NULL REFERENCES events(id),
    booker_id text NOT NULL,
    command_key text NOT NULL,
    request_hash text NOT NULL,
    hold_id uuid UNIQUE,
    reason text,
    participants jsonb,
    unit_price numeric,
    reserved_at timestamptz,
    expires_at timestamptz,
    PRIMARY KEY (event_id, booker_id, command_key),
    CHECK ((hold_id IS NULL AND reason IS NOT NULL AND participants IS NULL AND unit_price IS NULL
            AND reserved_at IS NULL AND expires_at IS NULL)
        OR (hold_id IS NOT NULL AND reason IS NULL AND participants IS NOT NULL AND unit_price IS NOT NULL
            AND unit_price > 0 AND reserved_at IS NOT NULL AND expires_at = reserved_at + interval '15 minutes' AND expires_at IS NOT NULL))
);

CREATE OR REPLACE FUNCTION paid_hold_open(published boolean, content jsonb, at_time timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT coalesce(published AND (content->>'price')::numeric > 0
        AND (content->>'registrationOpensAt')::timestamptz <= at_time
        AND at_time + interval '15 minutes' < (content->>'startsAt')::timestamptz, false)
$$;
