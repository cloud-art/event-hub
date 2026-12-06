<?php

// Вызывается из confirmation-delivery.php doubles. Меняем только собственный прокси.
function checkMailpit(PDO $db, string $schema, array $people, string $url, string $title): void
{
    $http = static function (string $url, string $method = 'GET', ?array $data = null): array {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 5, CURLOPT_HTTPHEADER => ['Content-Type: application/json']]);
        if ($data !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($data, JSON_THROW_ON_ERROR));
        }
        $reply = curl_exec($ch);
        $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($reply === false || $status < 200 || $status >= 300) {
            throw new RuntimeException("$method $url: HTTP $status");
        }
        return $reply === '' ? [] : json_decode($reply, true, flags: JSON_THROW_ON_ERROR);
    };
    $api = 'http://toxiproxy:8474/proxies';
    $proxy = "$api/$schema";
    $port = random_int(16000, 32000);
    $http($api, 'POST', ['name' => $schema, 'listen' => "0.0.0.0:$port", 'upstream' => 'mailpit:1025', 'enabled' => false]);
    try {
        $worker = static function () use ($port) {
            $p = proc_open([PHP_BINARY, '-d', 'zend.assertions=1', __DIR__.'/confirmation-delivery.php', 'worker', "smtp:$port"], [], $pipes);
            assert(proc_close($p) === 0);
        };
        $worker();
        assert($db->query('SELECT count(*) FROM registration_confirmations WHERE last_error IS NOT NULL AND sent_at IS NULL')->fetchColumn() === 1);
        $http($proxy, 'POST', ['enabled' => true]);
        $http("$proxy/toxics", 'POST', ['name' => 'slow', 'type' => 'latency', 'stream' => 'downstream',
            'toxicity' => 1, 'attributes' => ['latency' => 3500, 'jitter' => 0]]);
        $start = microtime(true);
        $worker();
        $elapsed = microtime(true) - $start;
        assert($elapsed >= 20 && $db->query('SELECT count(*) FROM registration_confirmations WHERE sent_at IS NOT NULL')->fetchColumn() === 1);
        $http("$proxy/toxics/slow", 'DELETE');
        $worker();
        assert($db->query('SELECT count(*) FROM registration_confirmations WHERE sent_at IS NOT NULL AND last_error IS NULL')->fetchColumn() === 2);
        foreach ($people as $person) {
            $mailpit = 'http://mailpit:8025/api/v1';
            $messages = $http("$mailpit/search?".http_build_query(['query' => 'to:'.$person['email']]))['messages'];
            assert(count($messages) === 1);
            $message = $http("$mailpit/message/".$messages[0]['ID']);
            assert(array_column($message['To'], 'Address') === [$person['email']] && empty($message['Cc']) && empty($message['Bcc']));
            assert($message['Subject'] === 'Запись подтверждена' && !str_contains($message['Text'], $url));
            assert(preg_match('~https://api\.example\.invalid/api/v1/registration-stream#[a-f0-9]{64}\b~', $message['Text']) === 1);
            assert(str_contains($message['Text'], $title));
        }
        printf("Mailpit: два отдельных подтверждения; задержка %.1f с; после недоступности повтор успешен.\n", $elapsed);
    } finally {
        $http($proxy, 'DELETE');
    }
}
