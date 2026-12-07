<?php

namespace App\Tests;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Адаптер D3: каждый скрипт tests/*.php (и самостоятельный tests/*.sh) из манифеста — отдельный тест PHPUnit.
 * Скрипт выполняется в своём процессе с zend.assertions=1 и в собственной пустой БД PostgreSQL.
 * Браузерные сценарии (web/…) выполняются Node.js с playwright-core из devDependencies apps/web.
 */
final class ScriptTest extends TestCase
{
    private const DEFAULT_TIMEOUT = 180;

    /**
     * @return iterable<string, array{string}>
     */
    public static function scripts(): iterable
    {
        $filter = (string) getenv('EVENTHUB_TEST_FILTER');
        $onlyCi = getenv('EVENTHUB_TEST_CI') === '1';
        foreach (Manifest::load(self::testsDir())->tests as $name => $test) {
            if (($filter !== '' && !str_contains($name, $filter)) || ($onlyCi && $test['ci'] !== true)) {
                continue;
            }
            yield $name.' ['.implode(' ', $test['requirements']).']' => [$name];
        }
    }

    #[DataProvider('scripts')]
    public function testScript(string $name): void
    {
        $test = Manifest::load(self::testsDir())->tests[$name];
        if (isset($test['external'])) {
            self::markTestSkipped('Внешний сценарий, адаптер его не запускает: '.$test['external']);
        }
        $available = array_filter(explode(',', (string) getenv('EVENTHUB_TEST_ENV')));
        if ($missing = array_diff($test['env'], $available)) {
            self::markTestSkipped('Нет окружения: '.implode(', ', $missing));
        }
        $database = null;
        $vars = [];
        if (in_array('db', $test['env'], true)) {
            [$database, $vars['DB_DSN']] = $this->createDatabase($name, ($test['prepare'] ?? null) === 'migrate');
        }
        if (in_array('doubles', $test['env'], true)) {
            // Двойники принадлежат только тестовому проекту: каждый тест начинает с пустых шлюза и почты.
            $this->double('POST', (string) getenv('GATEWAY_URL'), '/_admin/reset');
            foreach (['http://mailpit:8025', 'http://127.0.0.1:8025'] as $mailpit) {
                $this->double('DELETE', $mailpit, '/api/v1/messages');
            }
        }
        if (isset($test['gateway_chaos'])) {
            $this->double('PUT', (string) getenv('GATEWAY_URL'), '/_admin/chaos', $test['gateway_chaos']);
        }
        try {
            [$code, $output] = $this->execute($name, $test, $vars);
        } finally {
            if (isset($test['gateway_chaos'])) {
                $this->double('POST', (string) getenv('GATEWAY_URL'), '/_admin/chaos/reset');
            }
            if ($database !== null) {
                $this->admin()->exec("DROP DATABASE $database WITH (FORCE)");
            }
        }
        self::assertSame(0, $code, sprintf(
            "%s завершился с кодом %s. Требования: %s.\n--- вывод (последние строки) ---\n%s",
            $name,
            $code,
            implode(', ', $test['requirements']),
            implode("\n", array_slice(explode("\n", rtrim($output)), -40)),
        ));
    }

    private static function testsDir(): string
    {
        return dirname(__DIR__);
    }

    private function admin(): \PDO
    {
        return new \PDO((string) getenv('DB_DSN'), (string) getenv('DB_USER'), (string) getenv('DB_PASSWORD'), [
            \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
        ]);
    }

    /**
     * @return array{string, string}
     */
    private function createDatabase(string $name, bool $migrate): array
    {
        $database = 't_'.preg_replace('/[^a-z0-9]+/', '_', basename($name, '.php')).'_'.bin2hex(random_bytes(4));
        $this->admin()->exec("CREATE DATABASE $database");
        $dsn = preg_replace('/dbname=[^;]+/', 'dbname='.$database, (string) getenv('DB_DSN'));
        if ($migrate) {
            // Скрипт рассчитан на стенд, где схема public уже содержит рабочую проекцию.
            $db = new \PDO((string) $dsn, (string) getenv('DB_USER'), (string) getenv('DB_PASSWORD'), [
                \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
            ]);
            (new \App\Content\EventProjection($db))->migrate();
        }
        return [$database, (string) $dsn];
    }

    /**
     * @param array<string, mixed> $test
     * @param array<string, string> $vars
     * @return array{int, string}
     */
    private function execute(string $name, array $test, array $vars): array
    {
        $root = dirname(self::testsDir());
        if (str_starts_with($name, Manifest::WEB_PREFIX)) {
            $root = dirname((string) getenv('EVENTHUB_WEB_TESTS'));
            $command = ['node', 'tests/'.substr($name, strlen(Manifest::WEB_PREFIX))];
        } elseif (str_ends_with($name, '.sh')) {
            $command = ['sh', 'tests/'.$name];
        } else {
            $command = [PHP_BINARY, '-d', 'zend.assertions=1', '-d', 'assert.exception=1', 'tests/'.$name];
        }
        $command = [...$command, ...array_map('strval', $test['args'] ?? [])];
        $env = [...getenv(), ...array_map('strval', $test['vars'] ?? []), ...$vars];
        $stdin = isset($test['stdin']) ? ['file', self::testsDir().'/'.$test['stdin'], 'r'] : ['file', '/dev/null', 'r'];
        $log = tmpfile();
        if ($log === false) {
            throw new \RuntimeException('Не удалось создать файл вывода.');
        }
        $process = proc_open($command, [0 => $stdin, 1 => $log, 2 => $log], $pipes, $root, $env);
        if ($process === false) {
            throw new \RuntimeException("Не удалось запустить $name.");
        }
        $deadline = microtime(true) + (int) ($test['timeout'] ?? self::DEFAULT_TIMEOUT);
        while (($status = proc_get_status($process))['running'] && microtime(true) < $deadline) {
            usleep(50000);
        }
        $timedOut = $status['running'];
        if ($timedOut) {
            proc_terminate($process, 9);
        }
        $code = proc_close($process);
        $code = $status['running'] ? $code : $status['exitcode'];
        rewind($log);
        $output = (string) stream_get_contents($log);
        fclose($log);
        if ($timedOut) {
            return [-1, $output."\nПревышено время выполнения: ".($test['timeout'] ?? self::DEFAULT_TIMEOUT).' с.'];
        }
        return [$code, $output];
    }

    /**
     * @param array<string, mixed> $body
     */
    private function double(string $method, string $base, string $path, array $body = []): void
    {
        $context = stream_context_create(['http' => [
            'method' => $method,
            'header' => "Content-Type: application/json\r\n",
            'content' => json_encode((object) $body, JSON_THROW_ON_ERROR),
            'timeout' => 5,
        ]]);
        if (@file_get_contents(rtrim($base, '/').$path, false, $context) === false) {
            throw new \RuntimeException("Двойник не принял $method $base$path.");
        }
    }
}
