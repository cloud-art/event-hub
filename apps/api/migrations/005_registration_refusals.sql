CREATE TABLE IF NOT EXISTS registration_refusals (
    event_id text NOT NULL REFERENCES events(id),
    booker_id text NOT NULL,
    command_key text NOT NULL,
    request_hash text NOT NULL,
    reason text NOT NULL,
    PRIMARY KEY (event_id, booker_id, command_key)
);
