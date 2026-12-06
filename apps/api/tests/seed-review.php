<?php

use App\Kernel;
use Symfony\Component\HttpFoundation\Request;

require dirname(__DIR__).'/vendor/autoload.php';
if (getenv('ISOLATED_AUDIT_TEST') !== '1' || (int) ini_get('zend.assertions') !== 1
    || !isset($argv) || count($argv) !== 4 || !in_array($argv[1], ['before', 'after'], true)) {
    exit(2);
}
[, $mode, $free, $paid] = $argv;
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$credentials = ['email' => 'seed-review@example.invalid', 'password' => 'isolated-seed-review'];
if ($mode === 'before') {
    $db->prepare('INSERT INTO accounts(email,password_hash,verified_at) VALUES (?,?,now())')
        ->execute([$credentials['email'], password_hash($credentials['password'], PASSWORD_ARGON2ID)]);
    $flags = ['version' => 2, 'features' => array_map(fn ($name) => ['name' => $name,'enabled' => true,
        'strategies' => [['name' => 'default','parameters' => (object)[]]]], ['free-registration-public','paid-registration-public'])];
    $db->prepare('INSERT INTO registration_flag_snapshot VALUES (true,?) ON CONFLICT DO NOTHING')->execute([json_encode($flags)]);
}
$kernel = new Kernel('test', false);
$call = static function ($path, $method = 'GET', $body = null, $headers = []) use ($kernel) {
    $reply = $kernel->handle(Request::create(
        '/api/v1/'.$path,
        $method,
        server:$headers + ['CONTENT_TYPE' => 'application/json'],
        content:$body === null ? null : json_encode($body)
    ));
    assert($reply->getStatusCode() < 300, "$method $path: ".$reply->getStatusCode().' '.$reply->getContent());
    return json_decode($reply->getContent(), true);
};
$auth = ['HTTP_AUTHORIZATION' => 'Bearer '.$call('sessions/token', 'POST', $credentials)['access_token']];
foreach ([$free => null, $paid => 'paid'] as $id => $kind) {
    $access = $call("events/$id/registration-access", headers:$auth);
    assert($access['available'] === true && $access['format'] === 'online' && ($access['kind'] ?? null) === $kind);
    echo "$id: доступ подтверждён через Symfony\n";
}
if ($mode === 'before') {
    $call(
        "events/$free/registrations",
        'POST',
        ['participants' => [['name' => 'Участник','email' => $credentials['email'],'mode' => 'online']]],
        $auth + ['HTTP_IDEMPOTENCY_KEY' => 'seed-review']
    );
}
$rows = $call('me/events/dev-open-meeting', headers:$auth)['registrations'];
assert(count($rows) === 1 && $rows[0]['email'] === $credentials['email']);
if ($mode === 'after') {
    assert(!$call('events/dev-paid-meeting/registration-access', headers:$auth)['available']);
}
