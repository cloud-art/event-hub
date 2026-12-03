<?php
declare(strict_types=1);
if (getenv('SHARED_API_FIXTURE') !== 'isolated') exit(2);
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->beginTransaction();
if ($db->query('SELECT EXISTS(SELECT FROM accounts) OR EXISTS(SELECT FROM registrations)')->fetchColumn()) {
    throw new RuntimeException('Нужна новая база без аккаунтов и записей.');
}
$accounts = [];
foreach (['print-studio', 'city-archive'] as $i => $event) {
    $account = ['email' => "reader-$i@example.invalid", 'password' => bin2hex(random_bytes(24))];
    $insert = $db->prepare('INSERT INTO accounts(email,password_hash,verified_at) VALUES (?,?,now()) RETURNING id');
    $insert->execute([$account['email'], password_hash($account['password'], PASSWORD_ARGON2ID)]);
    $group = $db->prepare("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES (?,?,'shared-test','shared-test') RETURNING id");
    $group->execute([$event, $insert->fetchColumn()]);
    $registration = $db->prepare("INSERT INTO registrations(group_id,name,email,mode) VALUES (?,'Участник',?,'hall') RETURNING id");
    $registration->execute([$group->fetchColumn(), $account['email']]);
    $accounts[] = $account + ['event' => $event, 'registration' => $registration->fetchColumn()];
}
$db->commit();
echo json_encode($accounts, JSON_THROW_ON_ERROR);
