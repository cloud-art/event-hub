<?php

namespace App\Content;

final class EventBatch
{
    private static function atom(mixed $value): ?\DateTimeImmutable
    {
        if (!is_string($value) || str_starts_with($value, '0000') || str_contains($value, "\0")) {
            return null;
        }
        $date = \DateTimeImmutable::createFromFormat(\DateTimeInterface::ATOM, $value);
        // PostgreSQL принимает числовое смещение только до 15:59 включительно.
        return $date && abs($date->getOffset()) < 16 * 3600 && $date->format(\DateTimeInterface::ATOM) === $value ? $date : null;
    }

    public static function parse(string $body, bool $fullBitrix = false, ?int &$emptyVersion = null): array
    {
        $emptyVersion = null;
        $batch = json_decode($body, false, flags: JSON_THROW_ON_ERROR);
        if ($fullBitrix && $batch instanceof \stdClass && ($batch->events ?? null) === []
            && count(get_object_vars($batch)) === 2 && is_int($batch->assignmentVersion ?? null)
            && $batch->assignmentVersion > EventProjection::EXPORT_BASE) {
            $emptyVersion = $batch->assignmentVersion;
            return [];
        }
        if (!is_array($batch)) {
            throw new \UnexpectedValueException('Ожидался список мероприятий.');
        }
        $events = [];
        $version = null;
        foreach ($batch as $row) {
            if (!$row instanceof \stdClass) {
                throw new \UnexpectedValueException('Ожидалась карточка мероприятия.');
            }
            if ($fullBitrix) {
                if (!property_exists($row, 'organizerId') || !is_int($row->assignmentVersion ?? null)
                    || $row->assignmentVersion < 1 || ($version !== null && $row->assignmentVersion !== $version)) {
                    throw new \UnexpectedValueException('Недостоверный снимок назначений.');
                }
                $version = $row->assignmentVersion;
                if (($row->published ?? null) === false && !isset($row->contentRevision)) {
                    throw new \UnexpectedValueException('Снятие без версии карточки.');
                }
            }
            if (isset($row->contentRevision) && (!is_string($row->contentRevision) || !preg_match('/^[0-9a-f]{64}$/D', $row->contentRevision))) {
                throw new \UnexpectedValueException('Некорректная версия карточки.');
            }
            if (isset($row->publicationOnly)) {
                if ($row->publicationOnly !== true || ($row->published ?? null) !== false || !isset($row->contentRevision)
                    || !is_string($row->id ?? null) || !preg_match('/^[a-z0-9-]+$/D', $row->id) || isset($events[$row->id])
                    || array_diff(array_keys((array)$row), ['organizerId','assignmentVersion','id','published','publicationOnly','contentRevision'])
                    || (isset($row->organizerId) && (!is_string($row->organizerId) || !preg_match('/^[1-9][0-9]{0,17}$/D', $row->organizerId)))) {
                    throw new \UnexpectedValueException('Некорректное снятие публикации.');
                }
                $events[$row->id] = (array)$row;
                continue;
            }
            foreach (['id', 'title', 'city', 'venue', 'description', 'startsAt', 'timezone'] as $key) {
                if (!is_string($row->$key ?? null) || trim($row->$key) === '') {
                    throw new \UnexpectedValueException("Некорректное поле: $key");
                }
            }
            if (!preg_match('/^[a-z0-9-]+$/D', $row->id) || isset($events[$row->id]) || !is_bool($row->published ?? null)) {
                throw new \UnexpectedValueException('Ошибка идентификатора или признака публикации.');
            }
            foreach (['program', 'speakers'] as $key) {
                if (!is_array($row->$key ?? null) || array_filter($row->$key, fn ($v) => !is_string($v) || trim($v) === '')) {
                    throw new \UnexpectedValueException("Некорректный список: $key");
                }
            }
            if (!self::atom($row->startsAt)
                || !in_array($row->timezone, \DateTimeZone::listIdentifiers(), true)) {
                throw new \UnexpectedValueException('Некорректная дата или часовой пояс.');
            }
            if (isset($row->theme) && (!is_string($row->theme) || trim($row->theme) === '')) {
                throw new \UnexpectedValueException('Некорректная тема мероприятия.');
            }
            if (isset($row->catalogPoster) && !in_array($row->catalogPoster, ['press','plan'], true)) {
                throw new \UnexpectedValueException('Неизвестное назначение афиши.');
            }
            if (isset($row->hallCapacity) && (!is_int($row->hallCapacity) || $row->hallCapacity < 0)) {
                throw new \UnexpectedValueException('Некорректная вместимость зала.');
            }
            if (isset($row->format) && !in_array($row->format, ['onsite', 'online', 'hybrid'], true)) {
                throw new \UnexpectedValueException('Некорректный формат мероприятия.');
            }
            if (isset($row->price) && (!is_string($row->price) || !preg_match('/^[0-9]+(?:\.[0-9]{1,2}0*)?$/D', $row->price))) {
                throw new \UnexpectedValueException('Некорректная цена мероприятия.');
            }
            if (isset($row->registrationOpensAt)) {
                $opens = self::atom($row->registrationOpensAt);
                if (!$opens || $opens->setTimezone(new \DateTimeZone($row->timezone))->format(\DateTimeInterface::ATOM) !== $row->registrationOpensAt) {
                    throw new \UnexpectedValueException('Некорректное время открытия записи.');
                }
            }
            if (isset($row->streamUrl) && (!is_string($row->streamUrl) || !filter_var($row->streamUrl, FILTER_VALIDATE_URL)
                || !in_array(parse_url($row->streamUrl, PHP_URL_SCHEME), ['https', 'http'], true))) {
                throw new \UnexpectedValueException('Некорректная ссылка на трансляцию.');
            }
            if (isset($row->organizerId) && (!is_string($row->organizerId) || !preg_match('/^[1-9][0-9]{0,17}$/D', $row->organizerId))) {
                throw new \UnexpectedValueException('Некорректный ID организатора.');
            }
            $events[$row->id] = array_intersect_key((array) $row, array_flip([
                'organizerId', 'assignmentVersion',
                'id', 'title', 'city', 'venue', 'description', 'startsAt', 'timezone', 'program', 'speakers', 'published', 'hallCapacity', 'format',
                'price', 'registrationOpensAt', 'streamUrl', 'theme','catalogPoster','contentRevision',
            ]));
            if (property_exists($row, 'translations')) {
                if (!$row->translations instanceof \stdClass || array_keys((array)$row->translations) !== ['en']
                    || !$row->translations->en instanceof \stdClass) {
                    throw new \UnexpectedValueException('Ожидался объект translations.en.');
                }
                $en = [];
                foreach (get_object_vars($row->translations->en) as $key => $value) {
                    if (in_array($key, ['program', 'speakers'], true)) {
                        if (!is_array($value) || count($value) > count($row->$key)
                            || array_filter($value, fn ($v) => $v !== null && (!is_string($v) || trim($v) === ''))) {
                            throw new \UnexpectedValueException("Некорректный перевод списка: $key");
                        }
                        if (array_filter($value, fn ($v) => $v !== null)) {
                            $en[$key] = array_pad($value, count($row->$key), null);
                        }
                    } elseif (in_array($key, ['title','description','city','venue','theme'], true)
                        && isset($row->$key) && is_string($value) && trim($value) !== '') {
                        $en[$key] = $value;
                    } else {
                        throw new \UnexpectedValueException("Некорректное поле перевода: $key");
                    }
                }
                if ($en) {
                    $events[$row->id]['translations'] = ['en' => $en];
                }
            }
        }
        return $events;
    }
}
