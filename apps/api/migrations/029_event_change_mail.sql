ALTER TABLE registration_confirmations
    ADD COLUMN IF NOT EXISTS change_recipient text,
    ADD COLUMN IF NOT EXISTS change_details text;

CREATE OR REPLACE FUNCTION notify_event_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    change_key text := 'event-change:' || gen_random_uuid()::text;
BEGIN
    WITH active AS (
        SELECT r.id,r.email,g.booker_id FROM registrations r
        JOIN registration_groups g ON g.id=r.group_id
        WHERE g.event_id=NEW.id AND r.cancelled_at IS NULL
    ), recipients AS (
        SELECT id,email FROM active
        UNION ALL
        SELECT r.id,a.email FROM active r JOIN accounts a ON a.id::text=r.booker_id
    )
    INSERT INTO registration_confirmations(registration_id,delivery_key,change_recipient,change_details)
        SELECT DISTINCT ON (lower(email)) id,change_key || ':' || lower(email),email,
            concat_ws(', ', NEW.content->>'title', NEW.content->>'startsAt', NEW.content->>'timezone', NEW.content->>'venue')
        FROM recipients ORDER BY lower(email),id;
    RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER notify_event_change AFTER UPDATE OF content ON events
    FOR EACH ROW WHEN (
        (OLD.content->>'startsAt')::timestamptz IS DISTINCT FROM (NEW.content->>'startsAt')::timestamptz
        OR OLD.content->>'timezone' IS DISTINCT FROM NEW.content->>'timezone'
        OR OLD.content->>'venue' IS DISTINCT FROM NEW.content->>'venue')
    EXECUTE FUNCTION notify_event_change();
