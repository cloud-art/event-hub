-- NULL у старых попыток: доказательства, что POST не отправлялся, нет.
ALTER TABLE paid_payment_attempts ADD COLUMN IF NOT EXISTS send_state text
    CHECK (send_state IN ('prepared','authorized','revoked'));

CREATE OR REPLACE FUNCTION payment_unresolved(event_key text, allocation text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT FROM paid_payment_attempts p JOIN paid_hold_requests h USING (hold_id)
        WHERE h.event_id=event_key AND p.hold_id::text=allocation
        AND p.nonpayment_confirmed_at IS NULL AND p.captured_at IS NULL
        AND (p.send_state IS NULL OR p.send_state='authorized' OR p.gateway_payment_id IS NOT NULL))
$$;
