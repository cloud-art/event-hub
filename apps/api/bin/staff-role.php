<?php

if (!isset($argv) || count($argv) !== 4 || !in_array($argv[1], ['grant','revoke'], true)
    || !preg_match('/^[1-9][0-9]{0,17}$/D', $argv[2]) || !in_array($argv[3], ['organizer','admin'], true)) {
    fwrite(STDERR, "staff-role.php grant|revoke ID organizer|admin\n");
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$sql = $argv[1] === 'grant' ? 'INSERT INTO staff_roles VALUES (?,?) ON CONFLICT DO NOTHING'
    : 'DELETE FROM staff_roles WHERE account_id=? AND role=?';
$db->prepare($sql)->execute([$argv[2],$argv[3]]);
