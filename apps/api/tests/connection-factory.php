<?php

// Фабрика соединения (refactor-api-service-foundation 1.2): ленивость и чтение окружения
// в момент подключения, ошибка без параметров подключения, применение PGOPTIONS, сервис контейнера.
use App\Infrastructure\Database\ConnectionFactory;
use App\Infrastructure\Database\ConnectionUnavailable;
use App\Kernel;

require dirname(__DIR__).'/vendor/autoload.php';
if ((int) ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужен -d zend.assertions=1');
}
$dsn = (string) getenv('DB_DSN');
$user = (string) getenv('DB_USER');
$password = (string) getenv('DB_PASSWORD');
$failure = static function (ConnectionFactory $factory): string {
    try {
        $factory->open();
    } catch (ConnectionUnavailable $error) {
        return $error->getMessage().(string) $error->getPrevious()?->getMessage();
    }
    throw new AssertionError('Ожидался отказ подключения.');
};

// Ленивость: создание фабрики не читает окружение и не подключается.
putenv('DB_DSN=pgsql:host=unreachable.invalid;dbname=missing');
$factory = new ConnectionFactory();
putenv("DB_DSN=$dsn");
$db = $factory->connection();
assert((int) $db->query('SELECT 1')->fetchColumn() === 1);
assert($factory->connection() === $db);
$factory->reset();
assert($factory->connection() !== $db);
assert($factory->open() !== $factory->connection());

// Нет DSN: понятная причина без значений.
putenv('DB_DSN');
assert(str_contains($failure(new ConnectionFactory()), 'DB_DSN'));

// Неверный пароль и недоступный сервер: в тексте нет DSN, адреса, пользователя и пароля.
$secret = 'secret-'.bin2hex(random_bytes(8));
putenv("DB_DSN=$dsn");
putenv("DB_PASSWORD=$secret");
$text = $failure(new ConnectionFactory());
assert(preg_match('/\(SQLSTATE [0-9A-Z]{5}\)/', $text) === 1, $text);
foreach ([$secret, $dsn, $user, 'host='] as $hidden) {
    assert(!str_contains($text, $hidden), "Сообщение раскрывает параметр: $text");
}
putenv("DB_PASSWORD=$password");
$host = 'eventhub-missing-'.bin2hex(random_bytes(4)).'.invalid';
putenv("DB_DSN=pgsql:host=$host;dbname=missing_db_".bin2hex(random_bytes(4)));
$text = $failure(new ConnectionFactory());
assert(!str_contains($text, $host) && !str_contains($text, 'missing_db_'), "Сообщение раскрывает параметр: $text");
putenv("DB_DSN=$dsn");

// PGOPTIONS, заданный после создания фабрики, применяется при подключении.
$schema = 'factory_'.bin2hex(random_bytes(6));
$factory = new ConnectionFactory();
putenv("PGOPTIONS=-c search_path=$schema");
assert($factory->connection()->query('SHOW search_path')->fetchColumn() === $schema);
putenv('PGOPTIONS');
assert((new ConnectionFactory())->connection()->query('SHOW search_path')->fetchColumn() !== $schema);

// Контейнер собирается без подключения к БД; контроллеры маршрутов — его сервисы.
putenv('DB_DSN=pgsql:host=unreachable.invalid;dbname=missing');
$kernel = new Kernel('test', false);
$kernel->boot();
putenv("DB_DSN=$dsn");
$container = $kernel->getContainer();
assert($container->has('App\EventController') && !$container->has(PDO::class));
$router = $container->get('router');
assert($router->match('/api/v1/events')['_controller'] === 'App\EventController::catalog');
$kernel->shutdown();
echo "connection-factory: ok\n";
