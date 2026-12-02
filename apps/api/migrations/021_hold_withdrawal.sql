ALTER TABLE paid_hold_requests
    ADD COLUMN IF NOT EXISTS withdrawal_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS withdrawal_event_start timestamptz;
