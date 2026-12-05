ALTER TABLE registration_confirmations ADD COLUMN IF NOT EXISTS booker_group_notice boolean NOT NULL DEFAULT false;
