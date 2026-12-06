CREATE TABLE IF NOT EXISTS registration_stream_grants (
    token_hash text PRIMARY KEY,
    registration_id uuid NOT NULL REFERENCES registrations(id) ON DELETE CASCADE
);
