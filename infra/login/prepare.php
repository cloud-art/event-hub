<?php
declare(strict_types=1);

const API = 'https://api.eventhub.test';
const SITE = 'https://web.eventhub.test';

function request(string $url, ?array $payload = null, string $origin = SITE): array
{
    $http = curl_init($url);
    curl_setopt_array($http, [
        CURLOPT_CAINFO => '/state/tls/ca.crt', CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => 6, CURLOPT_PROXY => '',
        CURLOPT_HTTPHEADER => $payload === null ? [] : ["Origin: $origin", 'Content-Type: application/json'],
    ]);
    if ($payload !== null) {
        curl_setopt($http, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR));
    }
    $body = curl_exec($http);
    return [curl_getinfo($http, CURLINFO_RESPONSE_CODE), $body];
}

try {
    umask(0077);
    $lock = fopen('/state/setup.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        throw new RuntimeException('Подготовка уже выполняется.');
    }
    $db = new PDO(getenv('DB_DSN'), 'eventhub', getenv('DB_PASSWORD'));
    $file = '/state/account.json';
    if (!is_file($file)) {
        if ($db->query("SELECT EXISTS(SELECT 1 FROM accounts WHERE email LIKE 'local-login-%@example.invalid')")->fetchColumn()) {
            throw new RuntimeException('Нет файла реквизитов существующего демонстрационного аккаунта.');
        }
        $account = ['email' => 'local-login-'.bin2hex(random_bytes(12)).'@example.invalid',
            'password' => bin2hex(random_bytes(24))];
        $tmp = tempnam('/state', 'account-');
        if (file_put_contents($tmp, json_encode($account, JSON_THROW_ON_ERROR)."\n") === false || !rename($tmp, $file)) {
            throw new RuntimeException('Не удалось сохранить реквизиты.');
        }
    }
    $account = json_decode(file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
    if (!preg_match('/^local-login-[a-f0-9]{24}@example\.invalid$/D', $account['email'] ?? '')
        || !preg_match('/^[a-f0-9]{48}$/D', $account['password'] ?? '')) {
        throw new RuntimeException('Неверный формат локальных реквизитов.');
    }
    $user = $db->prepare('SELECT password_hash FROM accounts WHERE email=?');
    $owns = function () use ($user, $account): bool {
        $user->execute([$account['email']]);
        $hash = $user->fetchColumn();
        if ($hash !== false && !password_verify($account['password'], $hash)) {
            throw new RuntimeException('Аккаунт уже существует с другими реквизитами.');
        }
        return $hash !== false;
    };
    $owns();
    $login = API.'/api/v1/sessions/browser';
    if (request($login, [], 'https://other.invalid')[0] !== 403) {
        throw new RuntimeException('Проверьте доступность HTTPS API и проверку Origin.');
    }
    $status = request($login, $account)[0];
    if ($status === 204) exit(0);
    if ($status !== 401 || request(API.'/api/v1/accounts', $account)[0] !== 202 || !$owns()) {
        throw new RuntimeException('Не удалось подготовить запись аккаунта.');
    }
    $deadline = time() + 120;
    do {
        [$status, $body] = request('http://mailpit:8025/api/v1/search?query='.rawurlencode('to:'.$account['email']));
        foreach (($status === 200 ? json_decode($body, true)['messages'] ?? [] : []) as $message) {
            if (!in_array($account['email'], array_column($message['To'] ?? [], 'Address'), true)) continue;
            [$code, $detail] = request('http://mailpit:8025/api/v1/message/'.rawurlencode($message['ID']));
            if ($code !== 200 || !preg_match('~https://api\.eventhub\.test/confirm-email#([0-9a-f]{64})\b~',
                json_decode($detail, true)['Text'] ?? '', $match)) continue;
            if ($owns() && request(API.'/api/v1/accounts/confirm-email', ['token' => $match[1]])[0] === 204
                && request($login, $account)[0] === 204) exit(0);
        }
        sleep(2);
    } while (time() < $deadline);
    throw new RuntimeException('Подтверждение не получено за 120 секунд. Проверьте почту и повторите подготовку.');
} catch (Throwable $e) {
    fwrite(STDERR, ($e::class === RuntimeException::class ? $e->getMessage() : 'Ошибка подготовки локального аккаунта.')."\n");
    exit(1);
}
