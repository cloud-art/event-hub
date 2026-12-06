<?php

namespace App\Organizer;

use App\Content\EventProjection;
use App\Seats\SeatInventory;

final class Participants
{
    public function __construct(private \PDO $db)
    {
    }

    public function events(int $account, ?string $event = null, string $lang = 'ru'): array
    {
        $sql = "SELECT events.id,content->'translations' AS translations,content->>'title' AS title, jsonb_strip_nulls(jsonb_build_object(
            'startsAt',content->>'startsAt','timezone',content->>'timezone','format',content->>'format','city',content->>'city',
            'venue',content->>'venue','theme',content->>'theme','occupied',(SELECT count(*) FROM seat_allocations
                WHERE event_id=events.id AND (expires_at IS NULL OR expires_at>statement_timestamp()
                    OR payment_unresolved(event_id,allocation_key))))) AS summary,
            EXISTS (SELECT FROM staff_roles admin_role WHERE admin_role.account_id=? AND admin_role.role='admin') AS can_cancel,
            CASE WHEN content->>'format' IN ('hybrid','onsite')
              AND (".SeatInventory::HALL_BALANCE_SQL.") < 0 THEN true ELSE false END AS over_capacity
            FROM organizer_assignments a
            JOIN events ON events.id=a.event_id CROSS JOIN organizer_source s
            WHERE s.checked_at > clock_timestamp()-interval '60 seconds'
              AND EXISTS (SELECT FROM staff_roles r WHERE r.account_id=?
                  AND (r.role='admin' OR r.account_id=a.account_id))";
        $args = [$account, $account];
        if ($event !== null) {
            $sql .= ' AND events.id=?';
            $args[] = $event;
        }
        $query = $this->db->prepare($sql.' ORDER BY title,events.id');
        $query->execute($args);
        return array_map(static function (array $row) use ($lang): array {
            $summary = json_decode($row['summary'], true, flags:JSON_THROW_ON_ERROR);
            $localized = EventProjection::localize($summary + ['title' => $row['title'],
                'translations' => json_decode($row['translations'] ?? 'null', true, flags:JSON_THROW_ON_ERROR)], $lang);
            return [
            'id' => $row['id'],
            'title' => $localized['title'],
            'summary' => array_intersect_key($localized, $summary),
            ...($lang === 'en' ? ['fallbackFields' => $localized['fallbackFields']] : []),
            'overCapacity' => $row['over_capacity'] === true || $row['over_capacity'] === 't',
            'canCancel' => $row['can_cancel'] === true || $row['can_cancel'] === 't',
            ];
        }, $query->fetchAll(\PDO::FETCH_ASSOC));
    }

    private function selection(string $event, bool $cancelled, ?string $search): array
    {
        $sql = "SELECT r.id,r.name,r.email,CASE WHEN r.cancelled_at IS NULL THEN 'Подтверждена' ELSE 'Отменена' END AS status,
            r.cancelled_at,r.registered_at,to_char(r.registered_at AT TIME ZONE (e.content->>'timezone'),'DD.MM') AS date
            FROM registrations r JOIN registration_groups g ON r.group_id=g.id JOIN events e ON e.id=g.event_id
            WHERE e.id=?".($cancelled ? '' : ' AND r.cancelled_at IS NULL');
        $args = [$event];
        if ($search !== null) {
            $sql .= ' AND (strpos(lower(r.name),lower(?)) > 0 OR strpos(lower(r.email),lower(?)) > 0)';
            array_push($args, $search, $search);
        }
        return [$sql,$args];
    }

    public function page(string $event, bool $cancelled, int $offset, ?string $search): array
    {
        [$sql,$args] = $this->selection($event, $cancelled, $search);
        $query = $this->db->prepare("WITH selected AS ($sql), page AS (
            SELECT * FROM selected ORDER BY registered_at,id LIMIT 100 OFFSET ?)
            SELECT count(*) AS total,count(cancelled_at) AS cancelled,
                (SELECT json_agg(to_jsonb(page)-'registered_at'-'cancelled_at' ORDER BY registered_at,id) FROM page) AS rows
            FROM selected");
        $query->execute([...$args,$offset]);
        $row = $query->fetch();
        $total = (int)$row['total'];
        return ['participants' => json_decode($row['rows'] ?? '[]', true, flags:JSON_THROW_ON_ERROR),
            'hasMore' => $total - $offset > 100,'total' => $total] + ($cancelled ? ['cancelledTotal' => (int)$row['cancelled']] : []);
    }

    public function rows(string $event, bool $cancelled, int $limit, int $offset, ?string $search): \PDOStatement
    {
        [$sql,$args] = $this->selection($event, $cancelled, $search);
        $query = $this->db->prepare($sql.' ORDER BY r.registered_at,r.id LIMIT ? OFFSET ?');
        $query->execute([...$args,$limit,$offset]);
        return $query;
    }

    public function audit(int $account, ?string $event, ?string $job, string $action): void
    {
        $this->db->prepare('INSERT INTO participant_audit(account_id,event_id,file_id,action) VALUES (?,?,?,?)')
            ->execute([$account,$event,$job,$action]);
    }

    private function exportCsv(array $job): string
    {
        $file = fopen('php://temp', 'w+b');
        if ($file === false) {
            throw new \RuntimeException('Не удалось открыть файл выгрузки');
        }
        try {
            $header = "\xEF\xBB\xBFИмя;E-mail;Статус;\"Дата записи\"\r\n";
            $size = strlen($header);
            if (fwrite($file, $header) !== $size) {
                throw new \RuntimeException('Не удалось записать заголовок выгрузки');
            }
            $count = 0;
            foreach ($this->rows($job['event_id'], $job['include_cancelled'], 15001, 0, $job['search_query']) as $row) {
                if (++$count > 15000) {
                    throw new \LengthException('Превышен размер выгрузки');
                }
                $fields = [];
                foreach (['name','email','status','date'] as $key) {
                    $value = $row[$key] ?? '';
                    $fields[] = preg_match('/^(?:\s*[=+@-]|[\t\r\n])/u', $value) ? "'".$value : $value;
                }
                // fputcsv возвращает фактически записанную длину, в том числе при короткой записи.
                $expected = count($fields) - 1 + 2;
                foreach ($fields as $field) {
                    $expected += strlen($field);
                    if (strpbrk($field, ";\" \t\r\n") !== false) {
                        $expected += 2 + substr_count($field, '"');
                    }
                }
                if (fputcsv($file, $fields, ';', '"', '', "\r\n") !== $expected) {
                    throw new \RuntimeException('Строка выгрузки записана не полностью');
                }
                $size += $expected;
            }
            if (!fflush($file) || !rewind($file)) {
                throw new \RuntimeException('Не удалось подготовить выгрузку к чтению');
            }
            $csv = stream_get_contents($file);
            if ($csv === false || strlen($csv) !== $size) {
                throw new \RuntimeException('Файл выгрузки прочитан не полностью');
            }
            return $csv;
        } finally {
            fclose($file);
        }
    }

    public function prepareNext(): bool
    {
        $this->db->beginTransaction();
        try {
            $job = $this->db->query("SELECT * FROM participant_exports WHERE state='queued'
                ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED")->fetch(\PDO::FETCH_ASSOC);
            if (!$job) {
                $this->db->commit();
                return false;
            }
            $account = $job['account_id'];
            $event = $job['event_id'];
            $state = 'denied';
            $csv = null;
            $this->db->exec('SAVEPOINT prepare_export');
            try {
                if ($this->events($account, $event)) {
                    $csv = $this->exportCsv($job);
                    if ($this->events($account, $event)) {
                        $state = 'ready';
                    } else {
                        $csv = null;
                    }
                }
                $this->db->prepare('UPDATE participant_exports SET state=?,csv=? WHERE id=?')->execute([$state,$csv,$job['id']]);
                $this->audit($account, $event, $job['id'], 'prepare.'.$state);
            } catch (\Throwable $error) {
                $this->db->exec('ROLLBACK TO SAVEPOINT prepare_export');
                $this->db->prepare("UPDATE participant_exports SET state='failed',csv=NULL WHERE id=?")->execute([$job['id']]);
                $this->audit($account, $event, $job['id'], 'prepare.failed');
                error_log('Ошибка подготовки выгрузки участников: '.$error->getCode());
            }
            $this->db->commit();
            return true;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }
}
