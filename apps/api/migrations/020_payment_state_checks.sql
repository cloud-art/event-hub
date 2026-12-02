DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='paid_payment_attempts'::regclass
        AND conname='payment_outcomes_exclusive') THEN
        ALTER TABLE paid_payment_attempts ADD CONSTRAINT payment_outcomes_exclusive
            CHECK (captured_at IS NULL OR nonpayment_confirmed_at IS NULL);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='payment_refunds'::regclass
        AND conname='refund_mail_requires_result') THEN
        ALTER TABLE payment_refunds ADD CONSTRAINT refund_mail_requires_result
            CHECK (mail_sent_at IS NULL OR refund_id IS NOT NULL);
    END IF;
END;
$$;
