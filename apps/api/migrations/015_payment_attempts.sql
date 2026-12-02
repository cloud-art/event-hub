CREATE TABLE IF NOT EXISTS paid_payment_attempts (
    hold_id uuid PRIMARY KEY REFERENCES paid_hold_requests(hold_id),
    started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    nonpayment_confirmed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS unresolved_payment_allocation
    ON paid_payment_attempts ((hold_id::text)) WHERE nonpayment_confirmed_at IS NULL;

CREATE OR REPLACE FUNCTION payment_unresolved(event_key text, allocation text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT FROM paid_payment_attempts p JOIN paid_hold_requests h ON h.hold_id=p.hold_id
        WHERE h.event_id=event_key AND p.hold_id::text = allocation AND p.nonpayment_confirmed_at IS NULL)
$$;
