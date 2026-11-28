CREATE TABLE IF NOT EXISTS registration_flag_snapshot (
    singleton boolean PRIMARY KEY CHECK (singleton),
    config jsonb NOT NULL
);
