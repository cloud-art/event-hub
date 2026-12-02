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

function prepare(PDO $db, string $kind, string $prefix): int
{
    $file = "/state/$kind.json";
    $existing = $db->prepare('SELECT id,email,password_hash FROM accounts WHERE email LIKE ?');
    $existing->execute([$prefix.'%@example.invalid']);
    $rows = $existing->fetchAll(PDO::FETCH_ASSOC);
    if (!is_file($file)) {
        if ($rows) {
            throw new RuntimeException('Нет файла реквизитов существующего демонстрационного аккаунта.');
        }
        $account = ['email' => $prefix.bin2hex(random_bytes(12)).'@example.invalid',
            'password' => bin2hex(random_bytes(24))];
        $tmp = tempnam('/state', 'account-');
        if (file_put_contents($tmp, json_encode($account, JSON_THROW_ON_ERROR)."\n") === false || !rename($tmp, $file)) {
            throw new RuntimeException('Не удалось сохранить реквизиты.');
        }
    }
    $account = json_decode(file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
    if (!preg_match('/^'.$prefix.'[a-f0-9]{24}@example\.invalid$/D', $account['email'] ?? '')
        || !preg_match('/^[a-f0-9]{48}$/D', $account['password'] ?? '')) {
        throw new RuntimeException('Неверный формат локальных реквизитов.');
    }
    if ($rows && (count($rows) !== 1 || $rows[0]['email'] !== $account['email'])) {
        throw new RuntimeException('Конфликт демонстрационного аккаунта: '.$kind);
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
    if ($status === 204 && $rows && $owns()) return (int)$rows[0]['id'];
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
                && request($login, $account)[0] === 204) {
                $existing->execute([$account['email']]);
                return (int)$existing->fetchColumn();
            }
        }
        sleep(2);
    } while (time() < $deadline);
    throw new RuntimeException('Подтверждение не получено за 120 секунд. Проверьте почту и повторите подготовку.');
}

try {
    umask(0077);
    $lock = fopen('/state/setup.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        throw new RuntimeException('Подготовка уже выполняется.');
    }
    $db = new PDO(getenv('DB_DSN'), 'eventhub', getenv('DB_PASSWORD'));
    $ids = [];
    foreach (['account'=>'local-login-', 'organizer'=>'local-organizer-', 'admin'=>'local-admin-'] as $kind=>$prefix) {
        $id = prepare($db,$kind,$prefix);
        $roles = $db->prepare('SELECT role FROM staff_roles WHERE account_id=?');
        $roles->execute([$id]);
        foreach ($roles->fetchAll(PDO::FETCH_COLUMN) as $role) {
            if ($role !== $kind) throw new RuntimeException('Лишняя роль у демонстрационного аккаунта: '.$kind);
        }
        if ($kind !== 'account') $ids[] = $id;
    }
    echo implode(' ', $ids), "\n";
} catch (Throwable $e) {
    fwrite(STDERR, ($e::class === RuntimeException::class ? $e->getMessage() : 'Ошибка подготовки локального аккаунта.')."\n");
    exit(1);
}
