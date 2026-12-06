<?php

use App\Content\EventProjection;
use App\Kernel;
use App\Seats\SeatInventory;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('CATALOG_TEST') !== 'isolated' || (int)ini_get('zend.assertions') !== 1) {
    throw new RuntimeException('Нужны отдельная тестовая БД, CATALOG_TEST=isolated и -d zend.assertions=1.');
}
$schema = 'catalog_'.bin2hex(random_bytes(8));
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$db->exec("CREATE SCHEMA $schema");
try {
    $db->exec("SET search_path TO $schema");
    putenv("PGOPTIONS=-c search_path=$schema -c timezone=UTC");
    putenv('CONTENT_SOURCE=bitrix');
    $projection = new EventProjection($db);
    $projection->migrate();
    $card = ['published' => true, 'title' => 'Занятие', 'description' => 'Редкая метка: 10%_',
        'city' => 'Москва', 'theme' => 'Графика', 'timezone' => 'Europe/Moscow', 'startsAt' => '2100-05-01T22:00:00+00:00',
        'hallCapacity' => 1, 'format' => 'onsite'];
    $withoutTheme = $card;
    unset($withoutTheme['theme']);
    $projection->import([
        ['id' => 'b','catalogPoster' => 'press'] + $card, ['id' => 'a'] + $card, ['id' => 'c','timezone' => 'UTC','hallCapacity' => 2147483649] + $card,
        ['id' => 'd','title' => 'Лекция','city' => 'Казань','format' => 'online','timezone' => 'UTC','hallCapacity' => null] + $withoutTheme,
        ['id' => 'e','startsAt' => '2100-06-01T10:00:00+00:00','theme' => 'Кино'] + $card,
        ['id' => 'draft','published' => false] + $card, ['id' => 'past','startsAt' => '2000-01-01T10:00:00+00:00'] + $card,
    ]);
    $projection->import([['id' => 'withdrawn'] + $card]);
    $projection->import([['id' => 'withdrawn','published' => false] + $card]);
    $inventory = new SeatInventory($db);
    assert($inventory->allocate('b', 'last', ['participant' => 'hall'], true) === 'allocated');
    $kernel = new Kernel('test', false);
    $read = static function (array $params, int $status = 200, string $suffix = '') use ($kernel): array {
        $response = $kernel->handle(Request::create('/api/v1/events'.$suffix, 'GET', $params));
        assert($response->getStatusCode() === $status, $response->getContent());
        return json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR);
    };
    $ids = static fn (array $params) => array_column($read($params), 'id');
    assert($inventory->allocate('c', 'one', ['participant' => 'hall'], false) === 'allocated');
    assert($read([], 200, '/c/availability') === ['remaining' => 2147483648]);
    assert($ids(['seats' => '1']) === ['a','c','e']);
    assert($ids([]) === ['a','b','c','d','e']);
    $byId = array_column($read([]), null, 'id');
    assert($byId['a']['theme'] === $byId['b']['theme'] && $byId['a']['catalogPoster'] === null && $byId['b']['catalogPoster'] === 'press');
    assert($ids(['sort' => 'start']) === $ids([]));
    assert($ids(['q' => 'лекция']) === ['d']);
    assert($ids(['city' => 'Казань']) === ['d']);
    assert($ids(['theme' => 'Кино']) === ['e']);
    assert($ids(['city' => 'online']) === ['d']);
    assert($ids(['from' => '2100-05-02','to' => '2100-05-02']) === ['a','b','d']);
    assert($ids(['from' => '2100-05-01','to' => '2100-05-01']) === ['c']);
    $all = ['q' => 'МЕТКА: 10%_', 'city' => 'Москва', 'theme' => 'Графика', 'from' => '2100-05-02',
        'to' => '2100-05-02', 'seats' => '1', 'sort' => 'start'];
    assert($ids($all) === ['a']);
    assert($inventory->allocate('a', 'last', ['participant' => 'hall'], false) === 'allocated');
    assert($read($all) === []);
    assert($ids(['q' => '100%_']) === []);
    assert($inventory->release('b', 'last', 'participant'));
    assert($ids($all) === ['b']);
    putenv('CONTENT_SOURCE=mock');
    assert($read(['seats' => '1']) === []);
    foreach ([['from' => '2100-02-29'],['sort' => 'title'],['seats' => '2'],['q' => ['nested']]] as $invalid) {
        assert($read($invalid, 400) === ['error' => 'invalid_filter']);
    }
    $original = ['id' => 'a', 'program' => ['Встреча','Доклад'], 'speakers' => ['Анна','Олег'], 'venue' => 'Зал'] + $card;
    $projection->import([$original]);
    $ru = $read([], 200, '/a');
    $projection->import([$original + ['translations' => ['en' => [
        'title' => 'Studio', 'city' => 'Moscow', 'theme' => 'Art', 'venue' => 'Hall',
        'program' => [null,'Talk'], 'speakers' => ['Anna'], 'streamUrl' => 'private',
    ]]]]);
    assert($read([], 200, '/a') === $ru && $read(['lang' => 'ru'], 200, '/a') === $ru);
    $en = $read(['lang' => 'en'], 200, '/a');
    assert($en['title'] === 'Studio' && $en['city'] === 'Moscow' && $en['venue'] === 'Hall' && $en['theme'] === 'Art');
    assert($en['description'] === $ru['description']);
    assert($en['program'] === ['Встреча','Talk'] && $en['speakers'] === ['Anna','Олег']);
    assert($en['fallbackFields'] === ['description','program.0','speakers.1']);
    assert($en['filterValues']['city'] === 'Москва' && $en['filterValues']['theme'] === 'Графика');
    assert(!array_key_exists('translations', $en) && !array_key_exists('streamUrl', $en));
    assert($read(['lang' => 'en','q' => 'studio'] + $en['filterValues']) === [$en]);
    assert($read(['lang' => 'en','city' => 'Moscow']) === []);
    assert($ids(['lang' => 'en']) === $ids([]));
    $old = $read(['lang' => 'en'], 200, '/d');
    assert($old['title'] === 'Лекция' && in_array('title', $old['fallbackFields'], true));
    assert(!in_array('theme', $old['fallbackFields'], true));
    assert($read(['lang' => 'en'], 410, '/withdrawn') === ['error' => 'gone']);
    assert($read(['lang' => 'en'], 404, '/draft') === ['error' => 'not_found']);
    echo "Подборка каталога проверена.\n";
} finally {
    $db->exec("DROP SCHEMA $schema CASCADE");
}
