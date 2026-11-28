<?php

namespace App\Registration;

use App\Seats\SeatInventory;

final class FreeRegistration
{
    public function __construct(private \PDO $db) {}

    /** Только внутренний вызов: идентификатор заказчика предоставляет доверенный вызывающий код. */
    public function register(string $event, string $booker, string $key, array $rows): string
    {
        if ($booker === '' || $key === '' || !array_is_list($rows) || !$rows || count($rows) > 10) {
            throw new \InvalidArgumentException('Некорректная команда оформления группы.');
        }
        $participants = [];
        $modes = [];
        foreach ($rows as $row) {
            $email = $row['email'] ?? null;
            $name = $row['name'] ?? null;
            $mode = $row['mode'] ?? null;
            if (!is_string($name) || trim($name) === '' || !is_string($email) || !filter_var($email, FILTER_VALIDATE_EMAIL)
                || !in_array($mode, ['hall', 'online'], true)) {
                throw new \InvalidArgumentException('Некорректные данные участника.');
            }
            if (isset($modes[$email])) throw new \DomainException('duplicate');
            $modes[$email] = $mode;
            $participants[] = [trim($name), $email, $mode];
        }
        $hash = hash('sha256', json_encode($participants, JSON_THROW_ON_ERROR));
        $this->db->beginTransaction();
        try {
            $lock = $this->db->prepare('SELECT id FROM events WHERE id = ? FOR UPDATE');
            $lock->execute([$event]);
            if ($lock->fetchColumn() === false) throw new \DomainException('not_found');
            $prior = $this->db->prepare('SELECT id, request_hash, NULL AS reason FROM registration_groups WHERE event_id = ? AND booker_id = ? AND command_key = ?
                UNION ALL SELECT NULL, request_hash, reason FROM registration_refusals WHERE event_id = ? AND booker_id = ? AND command_key = ?');
            $prior->execute([$event, $booker, $key, $event, $booker, $key]);
            if ($saved = $prior->fetch()) {
                if ($saved['request_hash'] !== $hash) throw new \DomainException('key_conflict');
                if ($saved['reason'] !== null) throw new \DomainException($saved['reason']);
                $this->db->commit();
                return $saved['id'];
            }
            // Время проверяется после получения блокировки, даже если пришлось ждать импорта.
            $open = $this->db->prepare('SELECT free_registration_open(published, content, statement_timestamp()) FROM events WHERE id = ?');
            $open->execute([$event]);
            $id = $this->db->query('SELECT gen_random_uuid()')->fetchColumn();
            $this->db->exec('SAVEPOINT allocation');
            $result = $open->fetchColumn() ? (new SeatInventory($this->db))->allocateInTransaction($event, $id, $modes, false) : 'registration_closed';
            if ($result !== 'allocated') {
                $this->db->exec('ROLLBACK TO SAVEPOINT allocation');
                $this->db->prepare('INSERT INTO registration_refusals(event_id, booker_id, command_key, request_hash, reason) VALUES (?, ?, ?, ?, ?)')
                    ->execute([$event, $booker, $key, $hash, $result]);
                $this->db->commit();
                throw new \DomainException($result);
            }
            $group = $this->db->prepare('INSERT INTO registration_groups(id, event_id, booker_id, command_key, request_hash) VALUES (?, ?, ?, ?, ?)');
            $group->execute([$id, $event, $booker, $key, $hash]);
            $insert = $this->db->prepare('WITH participant AS (
                INSERT INTO registrations(group_id, name, email, mode) VALUES (?, ?, ?, ?) RETURNING id
            ) INSERT INTO registration_confirmations(registration_id) SELECT id FROM participant');
            foreach ($participants as $person) $insert->execute([$id, ...$person]);
            $this->db->commit();
            return $id;
        } catch (\Throwable $error) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $error;
        }
    }
}
