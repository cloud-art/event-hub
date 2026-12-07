<?php
// Проба (refactor-api-registration-module): OPTIONS и отказы без сессии маршрутов Registration не открывают
// соединение (DB_DSN указывает на закрытый порт). Запуск: php db-down-probe.php в каталоге apps/api образа.
require '/app/vendor/autoload.php';
use Symfony\Component\HttpFoundation\Request;
putenv('ACCOUNT_WEB_ORIGIN=https://web.example.invalid');
putenv('DB_DSN=pgsql:host=127.0.0.1;port=1;dbname=x');
$kernel = new App\Kernel('test', false);
$o = ['HTTP_ORIGIN' => 'https://web.example.invalid'];
foreach ([
    ['/api/v1/events/x/registrations', 'OPTIONS', $o], ['/api/v1/events/x/registration-access', 'OPTIONS', $o],
    ['/api/v1/events/x/paid-checkout', 'OPTIONS', $o], ['/api/v1/events/x/registrations', 'POST', []],
    ['/api/v1/me/events/x/registrations/00000000-0000-0000-0000-000000000000', 'OPTIONS', $o],
    ['/api/v1/organizer/events/x/registrations/00000000-0000-0000-0000-000000000000', 'DELETE', []],
    ['/api/v1/registration-stream', 'GET', []], ['/api/v1/registration-stream', 'POST', []],
] as [$path, $method, $server]) {
    $r = $kernel->handle(Request::create($path, $method, server: $server));
    echo "$method $path ", $r->getStatusCode(), "\n";
}
