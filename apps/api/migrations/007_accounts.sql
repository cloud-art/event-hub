CREATE TABLE IF NOT EXISTS accounts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    verified_at timestamptz,
    token_hash text UNIQUE,
    expires_at timestamptz,
    pending_token text,
    available_at timestamptz
);
