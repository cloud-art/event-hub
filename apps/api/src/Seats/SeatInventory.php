<?php

namespace App\Seats;

final class SeatInventory
{
    public function __construct(private \PDO $db) {}

    public function availability(string $id): array|string|null
    {
        $query = $this->db->prepare(<<<'SQL'
            SELECT published, withdrawn, content->>'format' AS format,
                   (content->>'hallCapacity')::int - (
                       SELECT count(*) FROM seat_allocations WHERE event_id = events.id AND mode = 'hall'
                       AND (expires_at IS NULL OR expires_at > statement_timestamp())
                   ) AS balance
            FROM events WHERE id = ?
            SQL);
        $query->execute([$id]);
        $row = $query->fetch(\PDO::FETCH_ASSOC);
        if (!$row || !$row['published']) return ($row['withdrawn'] ?? false) ? 'gone' : null;
        $known = in_array($row['format'], ['hybrid', 'onsite'], true) && $row['balance'] !== null;
        return [
            'remaining' => $known ? max(0, (int) $row['balance']) : null,
            'overCapacity' => $known && $row['balance'] < 0,
            'format' => $row['format'],
        ];
    }

    /** Участники передаются как пары «устойчивый идентификатор => hall|online». */
    public function allocate(string $id, string $key, array $participants, bool $hold): string
    {
        $this->db->beginTransaction();
        try {
            $result = $this->allocateInTransaction($id, $key, $participants, $hold);
            $this->db->commit();
            return $result;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    public function allocateInTransaction(string $id, string $key, array $participants, bool $hold): string
    {
        if (!$this->db->inTransaction()) throw new \LogicException('Для выделения мест нужна транзакция.');
        if ($key === '' || !$participants || count($participants) > 10) {
            throw new \InvalidArgumentException('Некорректная команда выделения мест.');
        }
        foreach ($participants as $person => $mode) {
            if (trim((string) $person) === '' || !in_array($mode, ['hall', 'online'], true)) {
                throw new \InvalidArgumentException('Некорректный участник или способ участия.');
            }
        }
        ksort($participants);
        $request = json_encode([$participants, $hold], JSON_THROW_ON_ERROR);
        $this->lock($id);
        $prior = $this->db->prepare('SELECT result, request = ?::jsonb AS matches FROM seat_commands WHERE event_id = ? AND command_key = ?');
        $prior->execute([$request, $id, $key]);
        if ($row = $prior->fetch()) {
            if (!$row['matches']) throw new \DomainException('Ключ уже использован другой командой.');
            return $row['result'];
        }
        $state = $this->availability($id);
        $result = 'allocated';
        if (!is_array($state)) {
            $result = 'unpublished';
        } else {
            $hall = count(array_keys($participants, 'hall', true));
            if (($hall && !in_array($state['format'], ['hybrid', 'onsite'], true))
                || ($hall < count($participants) && !in_array($state['format'], ['hybrid', 'online'], true))) {
                $result = 'unsupported_mode';
            } elseif ($hall && ($state['remaining'] === null || $state['remaining'] < $hall)) {
                $result = 'insufficient';
            }
        }
        if ($result === 'allocated') {
            $this->db->prepare('DELETE FROM seat_allocations WHERE event_id = ? AND expires_at <= statement_timestamp()')->execute([$id]);
            $ids = array_keys($participants);
            $marks = implode(',', array_fill(0, count($ids), '?'));
            $existing = $this->db->prepare("SELECT 1 FROM seat_allocations WHERE event_id = ? AND participant IN ($marks) LIMIT 1");
            $existing->execute([$id, ...$ids]);
            if ($existing->fetchColumn()) {
                $result = 'duplicate';
            } else {
                $expiry = $hold ? $this->db->query("SELECT statement_timestamp() + interval '15 minutes'")->fetchColumn() : null;
                $insert = $this->db->prepare('INSERT INTO seat_allocations(event_id, allocation_key, participant, mode, expires_at) VALUES (?, ?, ?, ?, ?)');
                foreach ($participants as $person => $mode) $insert->execute([$id, $key, $person, $mode, $expiry]);
            }
        }
        $this->db->prepare('INSERT INTO seat_commands(event_id, command_key, request, result) VALUES (?, ?, ?::jsonb, ?)')->execute([$id, $key, $request, $result]);
        return $result;
    }

    public function confirm(string $id, string $allocation, string $participant): bool
    {
        return $this->transition($id, $allocation, $participant, true);
    }

    public function release(string $id, string $allocation, string $participant): bool
    {
        return $this->transition($id, $allocation, $participant, false);
    }

    private function transition(string $id, string $allocation, string $participant, bool $confirm): bool
    {
        $this->db->beginTransaction();
        try {
            $this->lock($id);
            $sql = $confirm ? 'UPDATE seat_allocations SET expires_at = NULL' : 'DELETE FROM seat_allocations';
            $sql .= ' WHERE event_id = ? AND allocation_key = ? AND participant = ?';
            if ($confirm) $sql .= ' AND (expires_at IS NULL OR expires_at > statement_timestamp())';
            $query = $this->db->prepare($sql);
            $query->execute([$id, $allocation, $participant]);
            $this->db->commit();
            return $query->rowCount() === 1;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    private function lock(string $id): void
    {
        $query = $this->db->prepare('SELECT id FROM events WHERE id = ? FOR UPDATE');
        $query->execute([$id]);
        if ($query->fetchColumn() === false) throw new \DomainException('Неизвестное мероприятие.');
    }
}
