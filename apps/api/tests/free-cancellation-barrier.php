<?php

// Только для изолированной сети и тестовой базы сквозного сценария cancel-lesson.
$server = stream_socket_server('tcp://0.0.0.0:8090');
$db = new PDO(getenv('DB_DSN'), getenv('DB_USER'));
function client($server)
{
    $peer = stream_socket_accept($server, 120);
    if (!$peer) {
        throw new RuntimeException('Нет запроса от теста');
    }
    while (($line = fgets($peer)) !== false && trim($line) !== '') {
    }
    return $peer;
}
function reply($peer, $data)
{
    fwrite($peer, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n".json_encode($data));
    fclose($peer);
}
$peer = client($server);
$db->beginTransaction();
$db->query("SELECT id FROM events WHERE id='cancel-lesson' FOR UPDATE");
reply($peer, ['locked' => true]);
$deadline = microtime(true) + 10;
do {
    $db->query('SELECT pg_stat_clear_snapshot()');
    $waiting = (int)$db->query("SELECT count(*) FROM pg_stat_activity WHERE application_name='race-api'
        AND wait_event_type='Lock' AND query ILIKE '%FROM events%FOR UPDATE%'")->fetchColumn();
    if ($waiting === 2) {
        break;
    }
    usleep(10000);
} while (microtime(true) < $deadline);
$db->commit();
reply(client($server), ['waiting' => $waiting]);
