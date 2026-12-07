<?php

// Часть account-browser.sh (API-001): выполняется в контейнере api после account-events.cjs.
// Заказчику и коллеге из браузерного сценария задаётся известный пароль (только на изолированном
// стенде); затем каждый входит Bearer-клиентом и cookie-сессией сайта, и ответы кабинета совпадают.
// Код выхода 0 — проверка прошла.

$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
$event = 'account-lesson';
$site = (string) getenv('ACCOUNT_WEB_ORIGIN');
$query = $db->prepare("SELECT 'booker', a.email FROM registration_groups g JOIN accounts a ON a.id::text=g.booker_id::text
    WHERE g.event_id=? UNION SELECT DISTINCT 'participant', a.email FROM registration_groups g
    JOIN registrations r ON r.group_id=g.id JOIN accounts a ON a.id=r.participant_account_id
    WHERE g.event_id=? AND r.cancelled_at IS NULL AND a.id::text<>g.booker_id::text ORDER BY 1");
$query->execute([$event, $event]);
$accounts = $query->fetchAll(PDO::FETCH_KEY_PAIR);
if (array_keys($accounts) !== ['booker', 'participant']) {
    fwrite(STDERR, "Нет заказчика и коллеги из браузерного сценария.\n");
    exit(1);
}
$password = bin2hex(random_bytes(16));
$db->prepare('UPDATE accounts SET password_hash=? WHERE email IN (?,?)')
    ->execute([password_hash($password, PASSWORD_ARGON2ID), ...array_values($accounts)]);

$http = static function (string $method, string $path, array $headers = [], ?string $body = null): array {
    $curl = curl_init('http://127.0.0.1:8080/api/v1/'.$path);
    curl_setopt_array($curl, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HEADER => true, CURLOPT_TIMEOUT => 10, CURLOPT_PROXY => '']);
    if ($body !== null) {
        curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
    }
    $raw = (string) curl_exec($curl);
    $size = curl_getinfo($curl, CURLINFO_HEADER_SIZE);
    return [curl_getinfo($curl, CURLINFO_RESPONSE_CODE), substr($raw, 0, $size), substr($raw, $size)];
};
$failed = false;
foreach ($accounts as $role => $email) {
    $credentials = json_encode(['email' => $email, 'password' => $password]);
    [$code, , $body] = $http('POST', 'sessions/token', ['Content-Type: application/json'], $credentials);
    $bearer = ['Authorization: Bearer '.(json_decode($body, true)['access_token'] ?? '')];
    [$browserCode, $head] = $http('POST', 'sessions/browser', ['Content-Type: application/json', "Origin: $site"], $credentials);
    preg_match('/^set-cookie: __Host-eventhub=([0-9a-f]{64});/mi', $head, $cookie);
    $browser = ["Origin: $site", 'Cookie: __Host-eventhub='.($cookie[1] ?? '')];
    if ($code !== 200 || $browserCode !== 204 || !isset($cookie[1])) {
        fwrite(STDERR, "$role: вход не удался (token $code, browser $browserCode).\n");
        $failed = true;
        continue;
    }
    foreach (['me/events', "me/events/$event"] as $path) {
        foreach (['ru' => [], 'en' => ['Accept-Language: en']] as $lang => $language) {
            [$tokenStatus, , $tokenBody] = $http('GET', $path, [...$bearer, ...$language]);
            [$cookieStatus, , $cookieBody] = $http('GET', $path, [...$browser, ...$language]);
            $data = json_decode($tokenBody, true);
            $ids = $path === 'me/events' ? array_column($data['events'] ?? [], 'id') : [$data['id'] ?? null];
            $same = $tokenStatus === 200 && $cookieStatus === 200 && $tokenBody === $cookieBody && $ids === [$event];
            printf("%s %s %s: Bearer %d, cookie %d, участия %s — %s\n", $role, $path, $lang, $tokenStatus, $cookieStatus,
                implode(',', $ids), $same ? 'совпадают' : 'РАСХОЖДЕНИЕ');
            $failed = $failed || !$same;
        }
    }
    if ($role === 'participant' && !isset(json_decode($http('GET', "me/events/$event", $bearer)[2], true)['streamUrl'])) {
        fwrite(STDERR, "participant: Bearer-клиент не получил ссылку трансляции.\n");
        $failed = true;
    }
}
exit($failed ? 1 : 0);
