-- Обычная бронь длится ровно 15 минут; сократить её может только новое начало.
ALTER TABLE paid_hold_requests ADD COLUMN IF NOT EXISTS rescheduled_start timestamptz;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='paid_hold_requests'::regclass
        AND conname='paid_hold_deadline') THEN
        ALTER TABLE paid_hold_requests DROP CONSTRAINT paid_hold_requests_check,
            ADD CONSTRAINT paid_hold_deadline CHECK (
                (hold_id IS NULL AND reason IS NOT NULL AND participants IS NULL AND unit_price IS NULL
                    AND reserved_at IS NULL AND expires_at IS NULL AND rescheduled_start IS NULL)
                OR (hold_id IS NOT NULL AND reason IS NULL AND participants IS NOT NULL AND unit_price IS NOT NULL
                    AND unit_price > 0 AND reserved_at IS NOT NULL AND expires_at IS NOT NULL
                    AND expires_at = least(reserved_at + interval '15 minutes', rescheduled_start)));
    END IF;
END $$;

CREATE OR REPLACE FUNCTION shorten_rescheduled_holds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    WITH shortened AS (
        UPDATE paid_hold_requests h
        SET rescheduled_start=(NEW.content->>'startsAt')::timestamptz,
            expires_at=(NEW.content->>'startsAt')::timestamptz
        WHERE h.event_id=NEW.id AND h.expires_at > statement_timestamp()
            AND h.expires_at > (NEW.content->>'startsAt')::timestamptz
            AND EXISTS (SELECT FROM seat_allocations a WHERE a.event_id=h.event_id
                AND a.allocation_key=h.hold_id::text AND a.expires_at IS NOT NULL)
        RETURNING h.hold_id, h.expires_at
    )
    UPDATE seat_allocations a SET expires_at=s.expires_at FROM shortened s
    WHERE a.event_id=NEW.id AND a.allocation_key=s.hold_id::text AND a.expires_at IS NOT NULL;
    RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER shorten_rescheduled_holds AFTER UPDATE OF content ON events
    FOR EACH ROW WHEN ((NEW.content->>'startsAt')::timestamptz < (OLD.content->>'startsAt')::timestamptz)
    EXECUTE FUNCTION shorten_rescheduled_holds();
