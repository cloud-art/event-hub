<?php
declare(strict_types=1);

define('PUBLIC_API', getenv('ACCOUNT_API_ORIGIN') ?: 'https://api.eventhub.test');
define('API', getenv('PREPARE_API_URL') ?: PUBLIC_API);
define('SITE', getenv('ACCOUNT_WEB_ORIGIN') ?: 'https://web.eventhub.test');
define('MAILPIT', getenv('MAILPIT_URL') ?: 'http://mailpit:8025');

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
        throw new RuntimeException('Проверьте доступность API и проверку Origin.');
    }
    $status = request($login, $account)[0];
    if ($status === 204 && $rows && $owns()) return (int)$rows[0]['id'];
    if (getenv('REVIEW_EXISTING') === '1') {
        throw new RuntimeException('Не подтверждён вход существующего владельца: '.$kind);
    }
    if ($status !== 401 || request(API.'/api/v1/accounts', $account)[0] !== 202 || !$owns()) {
        throw new RuntimeException('Не удалось подготовить запись аккаунта.');
    }
    $deadline = time() + 120;
    do {
        [$status, $body] = request(MAILPIT.'/api/v1/search?query='.rawurlencode('to:'.$account['email']));
        foreach (($status === 200 ? json_decode($body, true)['messages'] ?? [] : []) as $message) {
            if (!in_array($account['email'], array_column($message['To'] ?? [], 'Address'), true)) continue;
            [$code, $detail] = request(MAILPIT.'/api/v1/message/'.rawurlencode($message['ID']));
            if ($code !== 200 || !preg_match('~'.preg_quote(SITE, '~').'/confirm-email#([0-9a-f]{64})\b~',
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
    if (getenv('REVIEW_EXISTING') === '0' && $db->query('SELECT EXISTS(SELECT FROM accounts)
        OR EXISTS(SELECT FROM organizer_assignments WHERE account_id IS NOT NULL)
        OR EXISTS(SELECT FROM bitrix_staff_links)')->fetchColumn()) {
        throw new RuntimeException('Первичная выдача ролей в непустой базе запрещена.');
    }
    $ids = [];
    foreach (['account'=>'local-login-', 'organizer'=>'local-organizer-', 'admin'=>'local-admin-'] as $kind=>$prefix) {
        if (getenv('REVIEW_EXISTING') === '1' && !is_file("/state/$kind.json")) {
            throw new RuntimeException('Нет исходных реквизитов: '.$kind);
        }
        $id = prepare($db,$kind,$prefix);
        $roles = $db->prepare('SELECT role FROM staff_roles WHERE account_id=?');
        $roles->execute([$id]);
        $assigned = $roles->fetchAll(PDO::FETCH_COLUMN);
        foreach ($assigned as $role) {
            if ($role !== $kind) throw new RuntimeException('Лишняя роль у демонстрационного аккаунта: '.$kind);
        }
        if (getenv('REVIEW_EXISTING') === '1'
            && $kind !== 'account' && !in_array($kind, $assigned, true)) {
            throw new RuntimeException('Ранее выданная роль отсутствует и не будет восстановлена: '.$kind);
        }
        if ($kind !== 'account') $ids[] = $id;
    }
    if (getenv('EVENTHUB_DEV_REGISTRATION') === '1') {
        $snapshot = ['version'=>2, 'features'=>array_map(static fn ($name)=>['name'=>$name, 'enabled'=>true,
            'strategies'=>[['name'=>'default', 'parameters'=>(object)[]]]], ['free-registration-public','paid-registration-public'])];
        $db->prepare('INSERT INTO registration_flag_snapshot(singleton,config) VALUES (true,?) ON CONFLICT DO NOTHING')
            ->execute([json_encode($snapshot, JSON_THROW_ON_ERROR)]);
        $credentials = file_get_contents('/state/account.json');
        $http = curl_init(API.'/api/v1/sessions/token');
        curl_setopt_array($http, [CURLOPT_RETURNTRANSFER=>true, CURLOPT_TIMEOUT=>6, CURLOPT_POSTFIELDS=>$credentials,
            CURLOPT_HTTPHEADER=>['Content-Type: application/json']]);
        $token = json_decode(curl_exec($http) ?: '{}', true)['access_token'] ?? null;
        if (!$token) throw new RuntimeException('Не удалось проверить вход участника.');
        $read = curl_init();
        curl_setopt_array($read, [CURLOPT_RETURNTRANSFER=>true, CURLOPT_TIMEOUT=>6, CURLOPT_HTTPHEADER=>['Authorization: Bearer '.$token]]);
        try {
            $deadline = time()+60;
            foreach (['DEV_FREE_ID'=>null, 'DEV_PAID_ID'=>'paid'] as $name=>$kind) {
                $id = getenv($name);
                if (!$id) throw new RuntimeException("Не передан $name.");
                curl_setopt($read, CURLOPT_URL, API.'/api/v1/events/'.rawurlencode($id).'/registration-access');
                do {
                    $access = json_decode(curl_exec($read) ?: '{}', true);
                    if (curl_getinfo($read, CURLINFO_RESPONSE_CODE) === 200 && ($access['available'] ?? false)
                        && ($access['format'] ?? null) === 'online' && ($access['kind'] ?? null) === $kind) break;
                    if (time() >= $deadline) throw new RuntimeException("Нет ожидаемой записи на $id. Проверьте импорт и флаги записи.");
                    sleep(1);
                } while (true);
            }
        } finally {
            curl_setopt_array($read, [CURLOPT_URL=>API.'/api/v1/sessions/token', CURLOPT_CUSTOMREQUEST=>'DELETE']);
            curl_exec($read);
        }
    }
    echo implode(' ', $ids), "\n";
} catch (Throwable $e) {
    fwrite(STDERR, ($e::class === RuntimeException::class ? $e->getMessage() : 'Ошибка подготовки локального аккаунта.')."\n");
    exit(1);
}
