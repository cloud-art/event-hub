CREATE TABLE IF NOT EXISTS events (
    id text PRIMARY KEY,
    published boolean NOT NULL,
    content jsonb NOT NULL
);
ALTER TABLE events ADD COLUMN IF NOT EXISTS withdrawn boolean NOT NULL DEFAULT false;
