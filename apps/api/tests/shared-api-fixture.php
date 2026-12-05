<?php
declare(strict_types=1);
if (getenv('SHARED_API_FIXTURE') !== 'isolated') exit(2);
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->beginTransaction();
if ($db->query('SELECT EXISTS(SELECT FROM accounts) OR EXISTS(SELECT FROM registrations)')->fetchColumn()) {
    throw new RuntimeException('Нужна новая база без аккаунтов и записей.');
}
$accounts = [];
$db->exec("INSERT INTO registration_flag_snapshot VALUES (true,
    '{\"version\":1,\"features\":[{\"name\":\"free-registration-public\",\"enabled\":true,\"strategies\":[{\"name\":\"default\",\"parameters\":{}}]}]}')
    ON CONFLICT(singleton) DO UPDATE SET config=excluded.config");
foreach (['print-studio', 'city-archive'] as $i => $event) {
    $account = ['email' => "reader-$i@example.invalid", 'password' => bin2hex(random_bytes(24))];
    $insert = $db->prepare('INSERT INTO accounts(email,password_hash,verified_at) VALUES (?,?,now()) RETURNING id');
    $insert->execute([$account['email'], password_hash($account['password'], PASSWORD_ARGON2ID)]);
    $group = $db->prepare("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES (?,?,'shared-test','shared-test') RETURNING id");
    $group->execute([$event, $insert->fetchColumn()]);
    $registration = $db->prepare("INSERT INTO registrations(group_id,name,email,mode) VALUES (?,'Участник',?,'hall') RETURNING id");
    $groupId=$group->fetchColumn();
    $registration->execute([$groupId, $account['email']]);
    $db->prepare("INSERT INTO seat_allocations(event_id,allocation_key,participant,mode) VALUES (?,?,?,'hall')")
        ->execute([$event,$groupId,$account['email']]);
    $accounts[] = $account + ['event' => $event, 'registration' => $registration->fetchColumn()];
}
$assigned=$db->query("SELECT account_id FROM organizer_assignments WHERE event_id='print-studio'")->fetchColumn();
if ($assigned) {
    $role=$db->prepare("INSERT INTO staff_roles SELECT id,'organizer' FROM accounts WHERE id=? RETURNING account_id");
    $role->execute([$assigned]);
    $staff=$role->fetchColumn();
    foreach ($accounts as &$person) {
        $who=$db->prepare('SELECT id FROM accounts WHERE email=?');
        $who->execute([$person['email']]);
        $person['organizer']=$staff!==false && $who->fetchColumn()===$staff;
    }
    unset($person);
    $group=$db->query("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES ('print-studio','staff-test','roster','roster') RETURNING id")->fetchColumn();
    $db->prepare("INSERT INTO registrations(group_id,name,email,mode,registered_at,cancelled_at)
        SELECT ?,'Группа',n||'@roster.invalid','online',now()+n*interval '1 millisecond',
        CASE WHEN n=137 THEN now() END FROM generate_series(1,137) n")->execute([$group]);
}
$db->commit();
echo json_encode($accounts, JSON_THROW_ON_ERROR);
