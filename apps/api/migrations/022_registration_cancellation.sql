-- Перенос после отмены не должен менять основание для возврата.
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS cancellation_event_start timestamptz;
