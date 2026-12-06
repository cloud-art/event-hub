<?php

if (!isset($argv) || count($argv) !== 3 || !preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $argv[1])
    || !preg_match('/^[1-9][0-9]{0,17}$/D', $argv[2])) {
    fwrite(STDERR, "resolve-registration-owner.php REGISTRATION_UUID ACCOUNT_ID\n");
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$resolve = $db->prepare('UPDATE registrations r SET participant_account_id=a.id,ownership_disputed=false
    FROM accounts a WHERE r.id=? AND a.id=? AND r.ownership_disputed AND r.participant_account_id IS NULL
    AND a.verified_at IS NOT NULL AND lower(r.email COLLATE "C")=lower(a.email COLLATE "C")');
$resolve->execute([$argv[1],$argv[2]]);
if ($resolve->rowCount() !== 1) {
    fwrite(STDERR, "Принадлежность записи не изменена.\n");
    exit(1);
}
