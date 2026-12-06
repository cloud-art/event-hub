CREATE OR REPLACE FUNCTION lock_group_registration_owners() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_key bigint;
BEGIN
    -- Места уже выделены всему составу как при записи, так и при подтверждении оплаты.
    FOR owner_key IN
        SELECT DISTINCT hashtextextended(lower(participant COLLATE "C"), 5641)
        FROM seat_allocations WHERE event_id=NEW.event_id AND allocation_key=NEW.id::text
        ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock(owner_key);
    END LOOP;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER group_registration_owner_locks BEFORE INSERT ON registration_groups
    FOR EACH ROW EXECUTE FUNCTION lock_group_registration_owners();
