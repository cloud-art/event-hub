<?php

declare(strict_types=1);
if (getenv('SHARED_API_FIXTURE') !== 'isolated') {
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->beginTransaction();
if ($db->query('SELECT EXISTS(SELECT FROM accounts) OR EXISTS(SELECT FROM registrations)')->fetchColumn()) {
    throw new RuntimeException('Нужна новая база без аккаунтов и записей.');
}
$accounts = [];
$db->exec("INSERT INTO registration_flag_snapshot VALUES (true,
    '{\"version\":1,\"features\":[{\"name\":\"free-registration-public\",\"enabled\":true,\"strategies\":[{\"name\":\"default\",\"parameters\":{}}]}]}')
    ON CONFLICT(singleton) DO UPDATE SET config=excluded.config");
$insert = $db->prepare('INSERT INTO accounts(email,password_hash,verified_at) VALUES (?,?,now()) RETURNING id');
foreach (['print-studio', 'city-archive'] as $i => $event) {
    $account = ['email' => "reader-$i@example.invalid", 'password' => bin2hex(random_bytes(24))];
    $insert->execute([$account['email'], password_hash($account['password'], PASSWORD_ARGON2ID)]);
    $accounts[] = $account + ['event' => $event,'id' => $insert->fetchColumn()];
}
foreach ($accounts as $i => $account) {
    $event = $account['event'];
    $group = $db->prepare("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES (?,?,'shared-test','shared-test') RETURNING id");
    $accountId = $account['id'];
    $booker = $accountId;
    if ($i === 0) {
        $insert->execute(['inviter@example.invalid',password_hash(bin2hex(random_bytes(24)), PASSWORD_ARGON2ID)]);
        $booker = $insert->fetchColumn();
        $group->execute([$event,$accountId]);
        $db->prepare("INSERT INTO registrations(group_id,name,email,mode) VALUES (?,'Коллега','guest@example.invalid','hall')")
            ->execute([$group->fetchColumn()]);
    } else {
        $hold = $db->prepare("INSERT INTO paid_hold_requests(event_id,booker_id,command_key,request_hash,hold_id,
            participants,unit_price,reserved_at,expires_at) VALUES (?,?,'prior','prior',gen_random_uuid(),
            '[[\"Коллега\",\"held@example.invalid\",\"hall\"]]',125,now(),now()+interval '15 minutes') RETURNING hold_id");
        $hold->execute([$event,$accountId]);
        $account['hold'] = $hold->fetchColumn();
    }
    $group->execute([$event, $booker]);
    $registration = $db->prepare("INSERT INTO registrations(group_id,name,email,mode) VALUES (?,'Участник',?,'hall') RETURNING id");
    $groupId = $group->fetchColumn();
    if ($i === 1) {
        $db->prepare('UPDATE registration_groups SET command_key=NULL WHERE id=?')->execute([$groupId]);
    }
    $registration->execute([$groupId, $account['email']]);
    $db->prepare("INSERT INTO seat_allocations(event_id,allocation_key,participant,mode) VALUES (?,?,?,'hall')")
        ->execute([$event,$groupId,$account['email']]);
    $accounts[$i] = $account + ['registration' => $registration->fetchColumn()];
}
$assigned = $db->query("SELECT account_id FROM organizer_assignments WHERE event_id='print-studio'")->fetchColumn();
if ($assigned) {
    $role = $db->prepare("INSERT INTO staff_roles SELECT id,'organizer' FROM accounts WHERE id=? RETURNING account_id");
    $role->execute([$assigned]);
    $staff = $role->fetchColumn();
    foreach ($accounts as &$person) {
        $who = $db->prepare('SELECT id FROM accounts WHERE email=?');
        $who->execute([$person['email']]);
        $person['organizer'] = $staff !== false && $who->fetchColumn() === $staff;
    }
    unset($person);
    $group = $db->query("INSERT INTO registration_groups(event_id,booker_id,command_key,request_hash)
        VALUES ('print-studio','staff-test','roster','roster') RETURNING id")->fetchColumn();
    $db->prepare("INSERT INTO registrations(group_id,name,email,mode,registered_at,cancelled_at)
        SELECT ?,'Группа',n||'@roster.invalid','online',now()+n*interval '1 millisecond',
        CASE WHEN n=137 THEN now() END FROM generate_series(1,137) n")->execute([$group]);
}
$inviter = $db->query("SELECT id FROM accounts WHERE email='inviter@example.invalid'")->fetchColumn();
$guests = [['Гость','paid-ru@example.invalid','hall'],['Guest','paid-en@example.invalid','hall']];
$paid = $db->prepare("INSERT INTO paid_hold_requests(event_id,booker_id,command_key,request_hash,hold_id,
    participants,unit_price,reserved_at,expires_at) VALUES ('print-studio',?,'paid','paid',gen_random_uuid(),
    ?,125,now(),now()+interval '15 minutes') RETURNING hold_id");
$paid->execute([$inviter,json_encode($guests)]);
$holdId = $paid->fetchColumn();
$db->prepare('INSERT INTO paid_payment_attempts(hold_id,captured_at) VALUES (?,now())')->execute([$holdId]);
$group = $db->prepare("INSERT INTO registration_groups(event_id,booker_id,paid_hold_id,request_hash)
    VALUES ('print-studio',?,?,'paid') RETURNING id");
$group->execute([$inviter,$holdId]);
$paidGroup = $group->fetchColumn();
foreach ($guests as $i => [$name,$email,$mode]) {
    $registration = $db->prepare('INSERT INTO registrations(group_id,name,email,mode) VALUES (?,?,?,?) RETURNING id');
    $registration->execute([$paidGroup,$name,$email,$mode]);
    $accounts[$i]['guest'] = ['email' => $email,'seat' => $registration->fetchColumn()];
}
$db->commit();
echo json_encode($accounts, JSON_THROW_ON_ERROR);
