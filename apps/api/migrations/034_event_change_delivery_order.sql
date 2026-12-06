CREATE SEQUENCE IF NOT EXISTS confirmation_enqueue_seq;
ALTER TABLE registration_confirmations ADD COLUMN IF NOT EXISTS enqueue_order bigint;
-- Старые задания сохраняют порядок по created_at; новые получают номер при постановке.
ALTER TABLE registration_confirmations ALTER COLUMN enqueue_order SET DEFAULT nextval('confirmation_enqueue_seq');
CREATE INDEX IF NOT EXISTS pending_change_recipient ON registration_confirmations (lower(change_recipient))
    WHERE sent_at IS NULL AND change_recipient IS NOT NULL;
