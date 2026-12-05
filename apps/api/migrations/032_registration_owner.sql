CREATE INDEX IF NOT EXISTS verified_account_email_key ON accounts (lower(email COLLATE "C")) WHERE verified_at IS NOT NULL;

-- Только первая установка переносит прежние права (точная локальная часть, домен без регистра).
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='registrations'::regclass AND attname='participant_account_id') THEN
        ALTER TABLE registrations ADD COLUMN participant_account_id bigint REFERENCES accounts(id),
            ADD COLUMN ownership_disputed boolean NOT NULL DEFAULT false;
        WITH owners AS (
            SELECT r.id, coalesce(max(a.id) FILTER (WHERE a.email=regexp_replace(r.email,'@[^@]+$','')
                || '@' || lower(substring(r.email from '@([^@]+)$'))),
                CASE WHEN count(*)=1 THEN min(a.id) END) AS owner
            FROM registrations r JOIN accounts a ON lower(a.email COLLATE "C")=lower(r.email COLLATE "C")
            WHERE a.verified_at IS NOT NULL GROUP BY r.id
        )
        UPDATE registrations r SET participant_account_id=o.owner,ownership_disputed=o.owner IS NULL
            FROM owners o WHERE r.id=o.id;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION bind_registration_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE email_key text := lower(NEW.email COLLATE "C"); owner bigint; candidates bigint;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(email_key, 5641));
    SELECT count(*),min(id) INTO candidates,owner FROM accounts
        WHERE verified_at IS NOT NULL AND lower(email COLLATE "C")=email_key;
    IF TG_TABLE_NAME='registrations' THEN
        NEW.participant_account_id := CASE WHEN candidates=1 THEN owner END;
        NEW.ownership_disputed := candidates>1;
    ELSE
        UPDATE registrations SET participant_account_id=CASE WHEN candidates=1 THEN owner END,
            ownership_disputed=candidates>1 WHERE lower(email COLLATE "C")=email_key
            AND participant_account_id IS NULL AND NOT ownership_disputed;
    END IF;
    RETURN NEW;
END $$;
CREATE INDEX IF NOT EXISTS unclaimed_registration_email ON registrations (lower(email COLLATE "C"))
    WHERE participant_account_id IS NULL AND NOT ownership_disputed;
CREATE OR REPLACE TRIGGER registration_owner BEFORE INSERT ON registrations
    FOR EACH ROW EXECUTE FUNCTION bind_registration_owner();
CREATE OR REPLACE TRIGGER confirmed_registration_owner AFTER INSERT OR UPDATE OF verified_at ON accounts
    FOR EACH ROW WHEN (NEW.verified_at IS NOT NULL) EXECUTE FUNCTION bind_registration_owner();
