ALTER TABLE registration_confirmations
    ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS available_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    ADD COLUMN IF NOT EXISTS last_error text;
CREATE INDEX IF NOT EXISTS pending_confirmation_delivery
    ON registration_confirmations (available_at, registration_id) WHERE sent_at IS NULL;
