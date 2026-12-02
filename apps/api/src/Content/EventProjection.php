<?php

namespace App\Content;

final class EventProjection
{
    private \PDO $db;

    public function __construct(?\PDO $db = null)
    {
        $this->db = $db ?? new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    }

    public function migrate(): void
    {
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/001_events.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/002_seats.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/003_registration_terms.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/004_free_registrations.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/005_registration_refusals.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/006_confirmation_delivery.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/007_accounts.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/008_sessions.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/009_registration_flags.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/010_registration_attempts.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/011_registration_identity.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/012_free_cancellation.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/013_cancellation_delivery.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/014_paid_holds.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/015_payment_attempts.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/016_group_payment.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/017_gateway_notifications.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/018_payment_refunds.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/019_payment_reconciliation.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/020_payment_state_checks.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/021_hold_withdrawal.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/022_registration_cancellation.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/023_rescheduled_holds.sql'));
        $this->db->exec(file_get_contents(__DIR__.'/../../migrations/024_registration_refunds.sql'));
    }

    public function import(array $events): void
    {
        $this->db->beginTransaction();
        try {
            $upsert = $this->db->prepare('INSERT INTO events (id, published, content, stream_url) VALUES (?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET published = excluded.published, content = excluded.content, stream_url = excluded.stream_url,
                    withdrawn = NOT excluded.published AND (events.published OR events.withdrawn)');
            foreach ($events as $event) {
                $published = $event['published'];
                $stream = $event['streamUrl'] ?? null;
                unset($event['published'], $event['streamUrl']);
                $upsert->execute([$event['id'], $published ? 'true' : 'false', json_encode($event, JSON_THROW_ON_ERROR), $stream]);
            }
            $this->db->commit();
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    public function published(): array
    {
        $rows = $this->db->query("SELECT content FROM events WHERE published ORDER BY (content->>'startsAt')::timestamptz, id");
        return array_map(fn ($v) => json_decode($v, true, flags: JSON_THROW_ON_ERROR), $rows->fetchAll(\PDO::FETCH_COLUMN));
    }

    public function find(string $id): array|string|null
    {
        $query = $this->db->prepare("SELECT CASE WHEN published THEN content ELSE '\"gone\"'::jsonb END
            FROM events WHERE (published OR withdrawn) AND id = ?");
        $query->execute([$id]);
        $value = $query->fetchColumn();
        return $value === false ? null : json_decode($value, true, flags: JSON_THROW_ON_ERROR);
    }
}
