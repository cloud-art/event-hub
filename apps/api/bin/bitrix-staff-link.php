<?php

if (!isset($argv) || count($argv) !== 4 || !in_array($argv[1], ['link', 'unlink'], true)
    || !preg_match('/^[1-9][0-9]{0,17}$/D', $argv[2]) || !preg_match('/^[1-9][0-9]{0,17}$/D', $argv[3])) {
    fwrite(STDERR, "bitrix-staff-link.php link|unlink BITRIX_USER_ID EVENTHUB_ACCOUNT_ID\n");
    exit(2);
}
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$sql = $argv[1] === 'link'
    ? 'INSERT INTO bitrix_staff_links SELECT ?,id FROM accounts WHERE id=? AND verified_at IS NOT NULL ON CONFLICT DO NOTHING'
    : 'DELETE FROM bitrix_staff_links WHERE bitrix_user_id=? AND account_id=?';
$statement = $db->prepare($sql);
$statement->execute([$argv[2], $argv[3]]);
if (!$statement->rowCount()) {
    fwrite(STDERR, "Привязка не изменена. Проверьте оба ID, подтверждение аккаунта и существующие привязки.\n");
    exit(1);
}
