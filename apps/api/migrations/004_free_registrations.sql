CREATE TABLE IF NOT EXISTS registration_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id text NOT NULL REFERENCES events(id),
    booker_id text NOT NULL,
    command_key text NOT NULL,
    request_hash text NOT NULL,
    UNIQUE (event_id, booker_id, command_key)
);
CREATE TABLE IF NOT EXISTS registrations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES registration_groups(id),
    name text NOT NULL,
    email text NOT NULL,
    mode text NOT NULL CHECK (mode IN ('hall', 'online')),
    UNIQUE (group_id, email)
);
CREATE TABLE IF NOT EXISTS registration_confirmations (
    registration_id uuid PRIMARY KEY REFERENCES registrations(id),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    sent_at timestamptz
);
