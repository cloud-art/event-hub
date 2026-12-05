CREATE TABLE IF NOT EXISTS account_recovery (
    account_id bigint PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    pending_token text,
    expires_at timestamptz NOT NULL,
    available_at timestamptz NOT NULL,
    lang text NOT NULL CHECK (lang IN ('ru','en')),
    return_path text NOT NULL
);
