ALTER TABLE registrations ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
