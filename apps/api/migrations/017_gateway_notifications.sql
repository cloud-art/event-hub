CREATE TABLE IF NOT EXISTS gateway_notifications (
    event_id uuid PRIMARY KEY,
    payload jsonb NOT NULL,
    received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    outcome text
);
CREATE INDEX IF NOT EXISTS pending_gateway_notifications ON gateway_notifications(received_at) WHERE outcome IS NULL;
ALTER TABLE paid_payment_attempts ADD COLUMN IF NOT EXISTS captured_at timestamptz;
ALTER TABLE registration_groups ALTER COLUMN command_key DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS paid_hold_id uuid UNIQUE REFERENCES paid_hold_requests(hold_id);
CREATE OR REPLACE FUNCTION payment_unresolved(event_key text, allocation text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT FROM paid_payment_attempts p JOIN paid_hold_requests h ON h.hold_id=p.hold_id
        WHERE h.event_id=event_key AND p.hold_id::text=allocation
        AND p.nonpayment_confirmed_at IS NULL AND p.captured_at IS NULL)
$$;
