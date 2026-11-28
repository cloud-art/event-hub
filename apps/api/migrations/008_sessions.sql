CREATE TABLE IF NOT EXISTS account_sessions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    client text NOT NULL CHECK (client IN ('browser','token')),
    expires_at timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '24 hours'),
    access_hash text UNIQUE,
    access_until timestamptz,
    refresh_hash text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS session_refresh_history (
    hash text PRIMARY KEY,
    session_id bigint NOT NULL REFERENCES account_sessions(id) ON DELETE CASCADE
);
