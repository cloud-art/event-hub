-- Старые задания подтверждения сохраняют состояние и прежний Message-ID.
ALTER TABLE registration_confirmations
    ADD COLUMN IF NOT EXISTS delivery_key text NOT NULL DEFAULT 'confirmation';
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'registration_confirmations'::regclass
        AND conname = 'registration_delivery_pkey') THEN
        ALTER TABLE registration_confirmations DROP CONSTRAINT registration_confirmations_pkey,
            ADD CONSTRAINT registration_delivery_pkey PRIMARY KEY (registration_id, delivery_key);
    END IF;
END $$;
