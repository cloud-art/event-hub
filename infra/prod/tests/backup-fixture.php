<?php

use App\Content\EventBatch;
use App\Content\EventProjection;
use App\Registration\PaidHold;
use App\Registration\PaymentNotifications;

require '/app/vendor/autoload.php';
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
if (($argv[1] ?? '') === 'seed') {
    $event = EventBatch::parse(file_get_contents('/opt/events.json'))['print-studio'];
    $event = array_replace($event, ['price'=>'2.50', 'format'=>'onsite', 'hallCapacity'=>1,
        'startsAt'=>'2100-01-01T12:00:00+03:00', 'registrationOpensAt'=>'2000-01-01T12:00:00+03:00']);
    (new EventProjection($db))->import([$event['id']=>$event]);
    $service = new PaidHold($db);
    $hold = $service->reserve($event['id'], 'backup-owner', 'backup-order', [
        ['name'=>'Участник', 'email'=>'backup@example.invalid', 'mode'=>'hall'],
    ]);
    if (!$service->beginPayment($event['id'], $hold)) throw new RuntimeException('Платёж не начат.');
    // Проверяем состояние EventHub, а не внешний шлюз: передаём тестовый результат.
    $db->beginTransaction();
    $outcome = (new PaymentNotifications($db))->applyStatus('payment.succeeded', [
        'id'=>$db->query('SELECT gen_random_uuid()')->fetchColumn(), 'paid'=>true, 'status'=>'succeeded',
        'metadata'=>['order_id'=>$hold], 'amount'=>['value'=>'2.50','currency'=>'RUB'],
        'captured_at'=>(new DateTimeImmutable($db->query('SELECT reserved_at FROM paid_hold_requests')->fetchColumn()))->format('Y-m-d\TH:i:s.uP'),
    ]);
    if ($outcome !== 'confirmed') throw new RuntimeException("Оплата не подтверждена: $outcome");
    $db->commit();
    exit;
}

$snapshot = [];
$confirmed = $db->query("SELECT count(*) FROM registrations r
    JOIN registration_groups g ON g.id=r.group_id
    JOIN paid_payment_attempts p ON p.hold_id=g.paid_hold_id
    JOIN seat_allocations s ON s.event_id=g.event_id AND s.allocation_key=g.paid_hold_id::text AND s.participant=r.email
    WHERE r.email='backup@example.invalid' AND r.cancelled_at IS NULL AND s.mode='hall' AND s.expires_at IS NULL
      AND p.gateway_payment_id IS NOT NULL AND p.captured_at IS NOT NULL
      AND p.request_body::jsonb->'amount' = '{\"value\":\"2.50\",\"currency\":\"RUB\"}'::jsonb")->fetchColumn();
if ((int)$confirmed !== 1) throw new RuntimeException('Регистрация, место и сумма подтверждённого платежа не совпали.');
foreach (['applied_migrations', 'events', 'paid_hold_requests', 'paid_payment_attempts',
    'registration_groups', 'registrations', 'seat_allocations', 'registration_confirmations', 'payment_refunds'] as $table) {
    $snapshot[$table] = $db->query("SELECT to_jsonb(t)::text AS row FROM $table t ORDER BY 1")->fetchAll(PDO::FETCH_COLUMN);
    if ($table !== 'applied_migrations' && count($snapshot[$table]) !== ($table === 'payment_refunds' ? 0 : 1)) {
        throw new RuntimeException("Неожиданное число строк: $table");
    }
}
$migrations = [];
foreach (glob('/app/migrations/*.sql') as $path) $migrations[basename($path)] = hash_file('sha256', $path);
if (!$migrations || $db->query('SELECT name,digest FROM applied_migrations ORDER BY name')->fetchAll(PDO::FETCH_KEY_PAIR) !== $migrations) {
    throw new RuntimeException('Журнал миграций не совпадает с текущей сборкой.');
}
echo json_encode($snapshot, JSON_THROW_ON_ERROR), "\n";
