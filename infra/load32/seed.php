<?php
declare(strict_types=1);
require '/app/vendor/autoload.php';
if (getenv('DB_DSN') !== 'pgsql:host=db;dbname=load32') throw new RuntimeException('Нужна отдельная БД load32');
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$projection = new App\Content\EventProjection($db);
$projection->migrate();
if ($db->query('SELECT EXISTS(SELECT FROM events) OR EXISTS(SELECT FROM accounts)')->fetchColumn()) {
    throw new RuntimeException('Нужна пустая учебная база');
}
$batch = App\Content\EventBatch::parse(file_get_contents('/load/snapshot.json'));
$event = $batch['print-studio'] ?? null;
if (!isset($event['title'])) throw new RuntimeException('Нет полной карточки в экспорте Битрикса');
// Меняем условия только у копии карточки, до штатного импорта.
$event = array_replace($event, ['published'=>true, 'price'=>'0', 'format'=>'onsite', 'hallCapacity'=>100,
    'startsAt'=>date(DATE_ATOM,time()+604800), 'registrationOpensAt'=>date(DATE_ATOM,time()-86400)]);
unset($event['organizerId'], $event['assignmentVersion'], $event['contentRevision']);
$projection->import(['print-studio'=>$event]);
$db->beginTransaction();
$db->exec(<<<'SQL'
INSERT INTO registration_flag_snapshot VALUES (true,'{"version":2,"features":[{"name":"free-registration-public","enabled":true,"strategies":[{"name":"default","parameters":{}}]}]}')
SQL);
$insert = $db->prepare('INSERT INTO accounts(email,password_hash,verified_at) VALUES (?, ?, now()) RETURNING id');
$session = $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,access_until,refresh_hash)
    VALUES (?,'token',?,now()+interval '24 hours',?)");
$rows = [];
for ($i=1; $i<=500; $i++) {
    $email = "load32-$i@example.invalid";
    $token = bin2hex(random_bytes(32));
    $insert->execute([$email, '!']);
    $session->execute([$insert->fetchColumn(), hash('sha256',$token), hash('sha256',random_bytes(32))]);
    $rows[] = compact('email','token');
}
$db->commit();
echo json_encode($rows, JSON_THROW_ON_ERROR);
