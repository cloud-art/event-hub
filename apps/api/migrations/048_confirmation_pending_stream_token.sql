-- Открытое значение требуется только пока SMTP может запросить повтор письма.
ALTER TABLE registration_confirmations ADD COLUMN IF NOT EXISTS pending_stream_token text;
