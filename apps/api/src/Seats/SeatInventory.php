<?php

namespace App\Seats;

final class SeatInventory
{
    public const HALL_BALANCE_SQL = <<<'SQL'
        (content->>'hallCapacity')::bigint - (
            SELECT count(*) FROM seat_allocations WHERE event_id = events.id AND mode = 'hall'
            AND (expires_at IS NULL OR expires_at > statement_timestamp() OR payment_unresolved(event_id, allocation_key))
        )
        SQL;
    private const PARTICIPANT_KEY = "CASE WHEN position('@' IN participant) > 0 THEN lower(participant COLLATE \"C\") ELSE participant END";
    public function __construct(private \PDO $db)
    {
    }

    public function availability(string $id): array|string|null
    {
        return $this->readAvailability($id, false);
    }

    private function readAvailability(string $id, bool $includeUnpublished): array|string|null
    {
        $query = $this->db->prepare("SELECT published, withdrawn, content->>'format' AS format, "
            .self::HALL_BALANCE_SQL.' AS balance FROM events WHERE id = ?');
        $query->execute([$id]);
        $row = $query->fetch(\PDO::FETCH_ASSOC);
        if (!$row || (!$includeUnpublished && !$row['published'])) {
            return ($row['withdrawn'] ?? false) ? 'gone' : null;
        }
        $known = in_array($row['format'], ['hybrid', 'onsite'], true) && $row['balance'] !== null;
        return [
            'remaining' => $known ? max(0, (int) $row['balance']) : null,
            'overCapacity' => $known && $row['balance'] < 0,
            'format' => $row['format'],
        ];
    }

    /** Участники передаются как пары «устойчивый идентификатор => hall|online». */
    public function allocate(string $id, string $key, array $participants, bool $hold, ?string $booker = null): string
    {
        $this->db->beginTransaction();
        try {
            $result = $this->allocateInTransaction($id, $key, $participants, $hold, $booker);
            $this->db->commit();
            return $result;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    public function allocateInTransaction(string $id, string $key, array $participants, bool $hold, ?string $booker = null, ?string $expiresAt = null): string
    {
        if (!$this->db->inTransaction()) {
            throw new \LogicException('Для выделения мест нужна транзакция.');
        }
        if ($key === '' || !$participants || count($participants) > 10) {
            throw new \InvalidArgumentException('Некорректная команда выделения мест.');
        }
        foreach ($participants as $person => $mode) {
            if (trim((string) $person) === '' || !in_array($mode, ['hall', 'online'], true)) {
                throw new \InvalidArgumentException('Некорректный участник или способ участия.');
            }
        }
        ksort($participants);
        $request = json_encode($booker === null ? [$participants, $hold] : [$participants, $hold, $booker], JSON_THROW_ON_ERROR);
        $this->lock($id);
        $prior = $this->db->prepare('SELECT result, request = ?::jsonb AS matches FROM seat_commands WHERE event_id = ? AND command_key = ?');
        $prior->execute([$request, $id, $key]);
        if ($row = $prior->fetch()) {
            if (!$row['matches']) {
                throw new \DomainException('Ключ уже использован другой командой.');
            }
            return $row['result'];
        }
        $result = $this->assign($id, $key, $participants, $hold, $booker, $expiresAt, false);
        $this->db->prepare('INSERT INTO seat_commands(event_id, command_key, request, result) VALUES (?, ?, ?::jsonb, ?)')->execute([$id, $key, $request, $result]);
        return $result;
    }

    /** После фиксации captured_at истёкшие места этой брони больше не считаются спорными. */
    public function recoverInTransaction(string $id, string $hold, array $participants, string $booker): string
    {
        if (!$this->db->inTransaction()) {
            throw new \LogicException('Для восстановления нужна транзакция.');
        }
        $this->lock($id);
        return $this->assign($id, $hold, $participants, false, $booker, null, true);
    }

    private function assign(
        string $id,
        string $key,
        array $participants,
        bool $hold,
        ?string $booker,
        ?string $expiresAt,
        bool $includeUnpublished
    ): string {
        $keys = [];
        foreach ($participants as $person => $mode) {
            $canonical = str_contains((string)$person, '@') ? strtolower((string)$person) : $person;
            $keys[$canonical] = $mode;
        }
        $state = $this->readAvailability($id, $includeUnpublished);
        $result = 'allocated';
        if (count($keys) !== count($participants)) {
            $result = 'duplicate';
        } elseif (!is_array($state)) {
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
            $this->db->prepare('DELETE FROM seat_allocations WHERE event_id = ? AND expires_at <= statement_timestamp()
                AND NOT payment_unresolved(event_id, allocation_key)')->execute([$id]);
            if ($booker !== null) {
                $count = $this->db->prepare('SELECT count(*) FROM seat_allocations WHERE event_id = ? AND booker_id = ?');
                $count->execute([$id, $booker]);
                if ($count->fetchColumn() + count($keys) > 10) {
                    $result = 'group_limit';
                }
            }
        }
        if ($result === 'allocated') {
            $ids = array_keys($keys);
            $marks = implode(',', array_fill(0, count($ids), '?'));
            $existing = $this->db->prepare('SELECT 1 FROM seat_allocations WHERE event_id = ? AND '.self::PARTICIPANT_KEY." IN ($marks) LIMIT 1");
            $existing->execute([$id, ...$ids]);
            if ($existing->fetchColumn()) {
                $result = 'duplicate';
            } else {
                $expiry = $hold ? ($expiresAt ?? $this->db->query("SELECT statement_timestamp() + interval '15 minutes'")->fetchColumn()) : null;
                $insert = $this->db->prepare('INSERT INTO seat_allocations(event_id, allocation_key, participant, mode, expires_at, booker_id) VALUES (?, ?, ?, ?, ?, ?)');
                foreach ($participants as $person => $mode) {
                    $insert->execute([$id, $key, $person, $mode, $expiry, $booker]);
                }
            }
        }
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
            $sql .= ' WHERE event_id = ? AND allocation_key = ? AND '.self::PARTICIPANT_KEY.' = ?';
            $sql .= ' AND NOT payment_unresolved(event_id, allocation_key)';
            if ($confirm) {
                $sql .= ' AND (expires_at IS NULL OR expires_at > statement_timestamp())';
            }
            $query = $this->db->prepare($sql);
            $query->execute([$id, $allocation, str_contains($participant, '@') ? strtolower($participant) : $participant]);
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
        if ($query->fetchColumn() === false) {
            throw new \DomainException('Неизвестное мероприятие.');
        }
    }
}
