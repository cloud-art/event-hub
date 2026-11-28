CREATE TABLE IF NOT EXISTS registration_attempts (
    account_id bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    attempted_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS registration_attempts_account_time
    ON registration_attempts (account_id, attempted_at);
