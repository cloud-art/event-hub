CREATE TABLE IF NOT EXISTS seat_allocations (
    event_id text NOT NULL REFERENCES events(id),
    participant text NOT NULL,
    allocation_key text NOT NULL,
    mode text NOT NULL CHECK (mode IN ('hall', 'online')),
    expires_at timestamptz,
    PRIMARY KEY (event_id, participant)
);
CREATE TABLE IF NOT EXISTS seat_commands (
    event_id text NOT NULL REFERENCES events(id),
    command_key text NOT NULL,
    request jsonb NOT NULL,
    result text NOT NULL,
    PRIMARY KEY (event_id, command_key)
);
