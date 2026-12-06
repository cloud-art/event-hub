<?php

namespace App\Account {
    final class VerifiedSession
    {
        public static function handle($request, $methods, $headers, $action)
        {
            return $action($GLOBALS['db'], ['id' => 1]);
        }
    }
}

namespace App\Organizer {
    function fputcsv($file, ...$args)
    {
        return $GLOBALS['fault'] === 'write' ? \fwrite($file, 'x') : \fputcsv($file, ...$args);
    }

    function stream_get_contents($file)
    {
        $contents = \stream_get_contents($file);
        return $GLOBALS['fault'] === 'read' ? substr($contents, 0, -1) : $contents;
    }
}

namespace {
    use App\Organizer\{OrganizerController,Participants};
    use Symfony\Component\HttpFoundation\Request;

    require dirname(__DIR__).'/vendor/autoload.php';
    require_once dirname(__DIR__).'/src/Organizer/Participants.php';
    require_once dirname(__DIR__).'/src/Organizer/OrganizerController.php';
    if (ini_get('zend.assertions') != 1) {
        exit(2);
    }
    $db = new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
    // Все данные, включая очередь и журнал, существуют только в этой сессии.
    $db->exec(<<<'SQL'
        CREATE TEMP TABLE events AS SELECT 'fixture'::text id, '{"timezone":"UTC","title":"Тест"}'::jsonb content;
        CREATE TEMP TABLE organizer_assignments AS SELECT 'fixture'::text event_id, 1 account_id;
        CREATE TEMP TABLE staff_roles AS SELECT 1 account_id, 'organizer'::text role;
        CREATE TEMP SEQUENCE checks;
        CREATE TEMP VIEW organizer_source AS SELECT CASE WHEN nextval('pg_temp.checks')=1 THEN now() END checked_at;
        CREATE TEMP TABLE registration_groups AS SELECT 1 id, 'fixture'::text event_id;
        CREATE TEMP TABLE registrations AS SELECT 1 id, 1 group_id, 'А; "Б"'::text name, 'a@example.invalid'::text email,
            now() registered_at, now() cancelled_at;
        CREATE TEMP TABLE seat_allocations (LIKE public.seat_allocations);
        CREATE TEMP TABLE participant_audit (account_id int,event_id text,file_id int,action text);
        CREATE TEMP TABLE participant_exports AS SELECT n id, n created_at, 1 account_id, 'fixture'::text event_id,
            true include_cancelled, NULL::text search_query, 'queued'::text state, NULL::text csv FROM generate_series(1,4) n;
        ALTER TABLE participant_exports ADD CHECK (id<>3 OR state<>'ready');
        SQL);
    $response = (new OrganizerController())->handle(Request::create('/?includeCancelled=1'), 'participants', 'fixture');
    assert($response->getStatusCode() === 403);
    assert(json_decode($response->getContent(), true) === ['error' => 'forbidden']);
    assert($db->query('SELECT action FROM pg_temp.participant_audit')->fetchColumn() === 'participants.denied');

    $db->exec('CREATE OR REPLACE TEMP VIEW organizer_source AS SELECT now() checked_at');
    $service = new Participants($db);
    foreach (['write','read','database','none'] as $index => $fault) {
        assert($service->prepareNext());
        $id = $index + 1;
        $job = $db->query("SELECT state,csv FROM pg_temp.participant_exports WHERE id=$id")->fetch(PDO::FETCH_ASSOC);
        if ($fault !== 'none') {
            assert($job === ['state' => 'failed','csv' => null]);
        } else {
            assert($job['state'] === 'ready' && str_contains($job['csv'], '"А; ""Б""";a@example.invalid;'));
        }
        assert($db->query("SELECT action FROM pg_temp.participant_audit WHERE file_id=$id")->fetchColumn() === 'prepare.'.$job['state']);
    }
    assert(!$service->prepareNext());
    echo "Инварианты списка участников и очереди CSV: OK\n";
}
