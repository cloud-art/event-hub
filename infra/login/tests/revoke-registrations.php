<?php

// Вызывается после проверки проекта и первого импорта созданной в прогоне карточки.
$event = getenv('REVIEW_EVENT');
$owner = getenv('REVIEW_OWNER');
if (PHP_SAPI !== 'cli' || !preg_match('/^audit-[0-9a-f]{24}$/D', $event ?: '')
    || !preg_match('/^[1-9]\d{0,17}$/D', $owner ?: '')) exit(2);
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->beginTransaction();
$group = $db->prepare("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
    SELECT event_id, account_id::text, ?, ? FROM organizer_assignments a
    WHERE a.event_id=? AND a.account_id=? AND NOT EXISTS
    (SELECT FROM registration_groups g WHERE g.event_id=a.event_id) RETURNING id");
$group->execute([$event,$event,$event,$owner]);
$id = $group->fetchColumn();
if (!$id) throw new RuntimeException('Карточка не пуста или назначение не совпадает.');
$db->commit();
// Триггер владельца держит блокировку каждого адреса до конца транзакции.
$rows = $db->prepare("INSERT INTO registrations(group_id,name,email,mode,registered_at,cancelled_at)
    SELECT ?, 'Участник', n||'@example.invalid','hall', now()+n*interval '1 millisecond',
        CASE WHEN n=15000 THEN now() END FROM generate_series(?::int,?::int) n");
for ($first = 1; $first <= 15000; $first += 500) {
    $rows->execute([$id,$first,$first+499]);
    if ($rows->rowCount() !== 500) throw new RuntimeException('Не создана партия тестовых строк.');
}
