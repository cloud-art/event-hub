ALTER TABLE events ADD COLUMN IF NOT EXISTS stream_url text;

CREATE OR REPLACE FUNCTION free_registration_open(published boolean, content jsonb, at_time timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT coalesce(published
        AND (content->>'price')::numeric = 0
        AND (content->>'registrationOpensAt')::timestamptz <= at_time
        AND at_time < (content->>'startsAt')::timestamptz, false)
$$;
