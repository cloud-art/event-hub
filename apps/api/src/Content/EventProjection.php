<?php

namespace App\Content;

use App\Seats\SeatInventory;

final class EventProjection
{
    public const EXPORT_BASE = 4000000000000000000;
    private \PDO $db;

    public function __construct(?\PDO $db = null)
    {
        $this->db = $db ?? new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    }

    public function migrate(): void
    {
        $nested = $this->db->inTransaction();
        if ($nested) {
            $this->db->exec('SAVEPOINT eventhub_local_migrate');
        } else {
            $this->db->beginTransaction();
        }
        try {
            $files = glob(__DIR__.'/../../migrations/*.sql');
            if (!$files) {
                throw new \RuntimeException('Файлы миграций не найдены.');
            }
            foreach ($files as $file) {
                $sql = file_get_contents($file);
                if ($sql === false) {
                    throw new \RuntimeException("Не удалось прочитать $file.");
                }
                $this->db->exec($sql);
            }
            if ($nested) {
                $this->db->exec('RELEASE SAVEPOINT eventhub_local_migrate');
            } else {
                $this->db->commit();
            }
        } catch (\Throwable $error) {
            if ($nested) {
                $this->db->exec('ROLLBACK TO SAVEPOINT eventhub_local_migrate');
                $this->db->exec('RELEASE SAVEPOINT eventhub_local_migrate');
            } elseif ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }
    }

    public function import(array $events, ?string $checkedAt = null, ?int $emptyVersion = null): bool
    {
        $this->db->beginTransaction();
        try {
            $assign = false;
            if ($checkedAt !== null && !$events) {
                if ($emptyVersion === null) {
                    // Старый [] не имеет номера и не может отменить принятый новый снимок.
                    $update = $this->db->prepare('UPDATE organizer_source SET checked_at=NULL WHERE singleton AND version<?');
                    $update->execute([self::EXPORT_BASE]);
                } else {
                    $update = $this->db->prepare('UPDATE organizer_source SET version=?,checked_at=NULL WHERE singleton AND version<?');
                    $update->execute([$emptyVersion, $emptyVersion]);
                }
                if (!$update->rowCount()) {
                    $this->db->rollBack();
                    return false;
                }
                $this->db->exec('DELETE FROM organizer_assignments');
            } elseif ($checkedAt !== null) {
                $version = null;
                foreach ($events as $row) {
                    if (!array_key_exists('organizerId', $row) || !is_int($row['assignmentVersion'] ?? null)
                        || ($version !== null && $version !== $row['assignmentVersion'])) {
                        throw new \UnexpectedValueException('Недостоверный снимок назначений.');
                    }
                    $version = $row['assignmentVersion'];
                }
                if ($version < 1) {
                    throw new \UnexpectedValueException('Нет положительной версии назначений.');
                }
                $update = $this->db->prepare('UPDATE organizer_source SET version=?,checked_at=? WHERE singleton AND version<?');
                $update->execute([$version, $checkedAt, $version]);
                $assign = $update->rowCount() > 0;
                if (!$assign) {
                    $this->db->rollBack();
                    return false;
                }
                $this->db->exec('DELETE FROM organizer_assignments');
            }
            $upsert = $this->db->prepare('INSERT INTO events (id, published, content, stream_url) VALUES (?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET published = excluded.published, content = excluded.content, stream_url = excluded.stream_url,
                    withdrawn = NOT excluded.published AND (events.published OR events.withdrawn)');
            foreach ($events as $event) {
                if (isset($event['contentRevision'])) {
                    $this->db->prepare('INSERT INTO bitrix_import_receipts VALUES (?,?) ON CONFLICT(event_id)
                        DO UPDATE SET revision=excluded.revision WHERE bitrix_import_receipts.revision<>excluded.revision')
                        ->execute([$event['id'],$event['contentRevision']]);
                    unset($event['contentRevision']);
                }
                if ($event['publicationOnly'] ?? false) {
                    $withdraw = $this->db->prepare('UPDATE events SET withdrawn=published OR withdrawn, published=false WHERE id=? RETURNING id');
                    $withdraw->execute([$event['id']]);
                    if ($withdraw->fetchColumn() !== false && $assign) {
                        $this->db->prepare('INSERT INTO organizer_assignments VALUES (?,?)')->execute([$event['id'],$event['organizerId']]);
                    }
                    continue;
                }
                $published = $event['published'];
                $stream = $event['streamUrl'] ?? null;
                $organizer = $event['organizerId'] ?? null;
                unset($event['published'], $event['streamUrl'], $event['organizerId'], $event['assignmentVersion']);
                $upsert->execute([$event['id'], $published ? 'true' : 'false', json_encode($event, JSON_THROW_ON_ERROR), $stream]);
                if ($assign) {
                    $this->db->prepare('INSERT INTO organizer_assignments VALUES (?,?)')->execute([$event['id'], $organizer]);
                }
            }
            $this->db->commit();
            return true;
        } catch (\Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    public static function localize(array $event, string $lang): array
    {
        $en = $event['translations']['en'] ?? [];
        unset($event['translations']);
        if (getenv('CONTENT_SOURCE') === 'bitrix') {
            $event['catalogPoster'] ??= null;
        }
        if ($lang !== 'en') {
            return $event;
        }

        $event['filterValues'] = array_intersect_key($event, ['city' => true, 'theme' => true]);
        $event['fallbackFields'] = [];
        foreach (['title','description','city','venue','theme'] as $field) {
            if (!isset($event[$field]) || $event[$field] === '') {
                continue;
            }
            if (isset($en[$field]) && trim($en[$field]) !== '') {
                $event[$field] = $en[$field];
            } else {
                $event['fallbackFields'][] = $field;
            }
        }
        foreach (['program','speakers'] as $field) {
            foreach ($event[$field] ?? [] as $i => $original) {
                if (isset($en[$field][$i]) && trim($en[$field][$i]) !== '') {
                    $event[$field][$i] = $en[$field][$i];
                } else {
                    $event['fallbackFields'][] = "$field.$i";
                }
            }
        }
        return $event;
    }

    public function published(array $filters = [], string $lang = 'ru'): array
    {
        $start = "(content->>'startsAt')::timestamptz";
        $localDate = "($start AT TIME ZONE (CASE WHEN content->>'format'='online' THEN 'Europe/Moscow' ELSE content->>'timezone' END))::date";
        $where = ['published', "$start > statement_timestamp()"];
        $params = [];
        if (isset($filters['q'])) {
            $texts = [];
            foreach (['title','description'] as $field) {
                $text = "content->>'$field'";
                if ($lang === 'en') {
                    $text = "coalesce(nullif(btrim(content#>>'{translations,en,$field}'), ''), $text)";
                }
                $texts[] = "strpos(lower($text), lower(?)) > 0";
            }
            $where[] = '('.implode(' OR ', $texts).')';
            array_push($params, $filters['q'], $filters['q']);
        }
        if (($filters['city'] ?? null) === 'online') {
            $where[] = "content->>'format' = 'online'";
        } elseif (isset($filters['city'])) {
            $where[] = "content->>'city' = ?";
            $params[] = $filters['city'];
        }
        foreach (['from' => '>=', 'to' => '<='] as $key => $comparison) {
            if (isset($filters[$key])) {
                $where[] = "$localDate $comparison ?::date";
                $params[] = $filters[$key];
            }
        }
        if (isset($filters['theme'])) {
            $where[] = "content->>'theme' = ?";
            $params[] = $filters['theme'];
        }
        if (isset($filters['seats'])) {
            $where[] = getenv('CONTENT_SOURCE') === 'bitrix'
                ? "content->>'format' IN ('hybrid','onsite') AND (".SeatInventory::HALL_BALANCE_SQL.') > 0'
                : 'FALSE';
        }
        $rows = $this->db->prepare('SELECT content FROM events WHERE '.implode(' AND ', $where)." ORDER BY $start, id COLLATE \"C\"");
        $rows->execute($params);
        return array_map(fn ($v) => self::localize(json_decode($v, true, flags: JSON_THROW_ON_ERROR), $lang), $rows->fetchAll(\PDO::FETCH_COLUMN));
    }

    public function find(string $id, string $lang = 'ru'): array|string|null
    {
        $query = $this->db->prepare("SELECT CASE WHEN published THEN content ELSE '\"gone\"'::jsonb END
            FROM events WHERE (published OR withdrawn) AND id = ?");
        $query->execute([$id]);
        $value = $query->fetchColumn();
        $event = $value === false ? null : json_decode($value, true, flags: JSON_THROW_ON_ERROR);
        return is_array($event) ? self::localize($event, $lang) : $event;
    }
}
