ALTER TABLE payment_refunds ADD COLUMN IF NOT EXISTS registration_id uuid UNIQUE REFERENCES registrations(id);
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_indexes WHERE schemaname=current_schema() AND indexname='one_full_payment_refund') THEN
        ALTER TABLE payment_refunds DROP CONSTRAINT payment_refunds_pkey;
        ALTER TABLE payment_refunds ADD PRIMARY KEY (operation_key);
        CREATE UNIQUE INDEX one_full_payment_refund ON payment_refunds(payment_id) WHERE registration_id IS NULL;
    END IF;
END $$;

-- Только индивидуальная отмена сохраняет начало события в самой записи.
CREATE OR REPLACE FUNCTION queue_registration_refund() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO payment_refunds(registration_id,payment_id,request_body)
    SELECT NEW.id,p.gateway_payment_id,json_build_object('payment_id',p.gateway_payment_id,
        'amount',json_build_object('value',round(h.unit_price,2)::text,'currency','RUB'))::text
    FROM registration_groups g JOIN paid_hold_requests h ON h.hold_id=g.paid_hold_id
    JOIN paid_payment_attempts p ON p.hold_id=h.hold_id
    WHERE g.id=NEW.group_id AND p.captured_at IS NOT NULL;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER registration_refund AFTER UPDATE OF cancelled_at ON registrations
    FOR EACH ROW WHEN (OLD.cancelled_at IS NULL AND NEW.cancellation_event_start >= NEW.cancelled_at + interval '24 hours')
    EXECUTE FUNCTION queue_registration_refund();
