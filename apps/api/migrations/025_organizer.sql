CREATE TABLE IF NOT EXISTS staff_roles (
    account_id bigint REFERENCES accounts NOT NULL,
    role text NOT NULL CHECK (role IN ('organizer','admin')),
    PRIMARY KEY (account_id,role)
);
CREATE TABLE IF NOT EXISTS organizer_source (
    singleton boolean PRIMARY KEY CHECK (singleton),
    version bigint NOT NULL DEFAULT 0,
    checked_at timestamptz
);
INSERT INTO organizer_source(singleton) VALUES (true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS organizer_assignments (
    event_id text PRIMARY KEY REFERENCES events,
    account_id bigint
);
CREATE TABLE IF NOT EXISTS participant_exports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id text NOT NULL REFERENCES events,
    account_id bigint NOT NULL REFERENCES accounts,
    include_cancelled boolean NOT NULL,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','ready','failed','denied')),
    created_at timestamptz NOT NULL DEFAULT now(),
    csv text
);
CREATE TABLE IF NOT EXISTS participant_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id bigint NOT NULL, event_id text, file_id uuid, action text NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS registered_at timestamptz;
ALTER TABLE registrations ALTER COLUMN registered_at SET DEFAULT statement_timestamp();
UPDATE registrations r SET registered_at=c.created_at FROM registration_confirmations c
WHERE c.registration_id=r.id AND c.delivery_key='confirmation' AND r.registered_at IS NULL;
