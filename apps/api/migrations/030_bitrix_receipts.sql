CREATE TABLE IF NOT EXISTS bitrix_import_receipts (
    event_id text PRIMARY KEY,
    revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{64}$')
);
