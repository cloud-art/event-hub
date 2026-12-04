<?php

namespace App\Organizer;

use App\Seats\SeatInventory;

final class Participants
{
    public function __construct(private \PDO $db) {}

    public function events(int $account, ?string $event = null): array
    {
        $sql = "SELECT events.id,content->>'title' AS title,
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
        return array_map(static fn (array $row): array => [
            'id' => $row['id'],
            'title' => $row['title'],
            'overCapacity' => $row['over_capacity'] === true || $row['over_capacity'] === 't',
            'canCancel' => $row['can_cancel'] === true || $row['can_cancel'] === 't',
        ], $query->fetchAll(\PDO::FETCH_ASSOC));
    }

    public function rows(string $event, bool $cancelled, int $limit, int $offset, ?string $search): \PDOStatement
    {
        $sql = "SELECT r.id,r.name,r.email,CASE WHEN r.cancelled_at IS NULL THEN 'Подтверждена' ELSE 'Отменена' END AS status,
            to_char(r.registered_at AT TIME ZONE (e.content->>'timezone'),'DD.MM') AS date
            FROM registrations r JOIN registration_groups g ON r.group_id=g.id JOIN events e ON e.id=g.event_id
            WHERE e.id=?".($cancelled ? '' : ' AND r.cancelled_at IS NULL');
        $args = [$event];
        if ($search !== null) {
            $sql .= ' AND (strpos(lower(r.name),lower(?)) > 0 OR strpos(lower(r.email),lower(?)) > 0)';
            array_push($args,$search,$search);
        }
        $query = $this->db->prepare($sql.' ORDER BY r.registered_at,r.id LIMIT ? OFFSET ?');
        $query->execute([...$args,$limit,$offset]);
        return $query;
    }

    public function audit(int $account, ?string $event, ?string $job, string $action): void
    {
        $this->db->prepare('INSERT INTO participant_audit(account_id,event_id,file_id,action) VALUES (?,?,?,?)')
            ->execute([$account,$event,$job,$action]);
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
            if ($this->events($account,$event)) {
                $file = fopen('php://temp','w+b');
                fwrite($file,"\xEF\xBB\xBF");
                fputcsv($file,['Имя','E-mail','Статус','Дата записи'],';','"','',"\r\n");
                $count = 0;
                foreach ($this->rows($event,$job['include_cancelled'],15001,0,$job['search_query']) as $row) {
                    if (++$count > 15000) break;
                    $fields = [];
                    foreach (['name','email','status','date'] as $key) {
                        $value = $row[$key] ?? '';
                        $fields[] = preg_match('/^(?:\s*[=+@-]|[\t\r\n])/u',$value) ? "'".$value : $value;
                    }
                    fputcsv($file,$fields,';','"','',"\r\n");
                }
                if ($count > 15000) $state = 'failed';
                elseif ($this->events($account,$event)) {
                    rewind($file);
                    $csv = stream_get_contents($file);
                    $state = 'ready';
                }
                fclose($file);
            }
            $this->db->prepare('UPDATE participant_exports SET state=?,csv=? WHERE id=?')->execute([$state,$csv,$job['id']]);
            $this->audit($account,$event,$job['id'],'prepare.'.$state);
            $this->db->commit();
            return true;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }
}
