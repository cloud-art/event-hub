ALTER TABLE paid_payment_attempts
    ADD COLUMN IF NOT EXISTS reconcile_after timestamptz DEFAULT (now() + interval '1 minute'),
    ADD COLUMN IF NOT EXISTS reconcile_outcome text;
CREATE INDEX IF NOT EXISTS due_payment_reconciliation ON paid_payment_attempts(reconcile_after,hold_id)
    WHERE captured_at IS NULL AND nonpayment_confirmed_at IS NULL AND reconcile_after IS NOT NULL;
UPDATE gateway_notifications SET outcome=NULL
    WHERE outcome='deferred_event' AND payload->>'event'='payment.canceled';
