<?php

namespace App\Tests;

use Symfony\Component\Yaml\Yaml;

/**
 * Манифест tests/manifest.yaml: каждый файл каталога tests/ описан ровно один раз.
 * Записи с префиксом web/ — браузерные сценарии apps/web/tests; их наличие проверяется,
 * когда каталог сценариев доступен раннеру (EVENTHUB_WEB_TESTS).
 */
final class Manifest
{
    public const ENVIRONMENTS = ['db', 'export-fixture', 'bitrix', 'doubles', 'chaos', 'web'];
    public const WEB_PREFIX = 'web/';
    private const TEST_KEYS = [
        'requirements', 'env', 'ci', 'vars', 'args', 'stdin', 'prepare', 'gateway_chaos', 'timeout', 'external', 'note',
    ];
    private const HELPER_KEYS = ['used_by', 'note'];

    /**
     * @param array<string, array<string, mixed>> $tests
     * @param array<string, array<string, mixed>> $helpers
     */
    private function __construct(public readonly array $tests, public readonly array $helpers)
    {
    }

    public static function load(string $testsDir): self
    {
        $data = Yaml::parseFile($testsDir.'/manifest.yaml');
        if (!is_array($data) || array_diff(array_keys($data), ['tests', 'helpers'])
            || !is_array($data['tests'] ?? null) || !is_array($data['helpers'] ?? [])) {
            throw new \UnexpectedValueException('manifest.yaml: ожидались разделы tests и helpers.');
        }
        $tests = $data['tests'];
        $helpers = $data['helpers'] ?? [];
        $errors = [];
        foreach ($tests as $name => $test) {
            $errors = [...$errors, ...self::testErrors((string) $name, $test)];
        }
        foreach ($helpers as $name => $helper) {
            if (!is_array($helper) || array_diff(array_keys($helper), self::HELPER_KEYS) || !is_string($helper['used_by'] ?? null)) {
                $errors[] = "$name: у вспомогательного файла нужен used_by.";
            }
            if (isset($tests[$name])) {
                $errors[] = "$name: файл одновременно тест и вспомогательный.";
            }
        }
        $files = array_map('basename', array_filter(
            glob($testsDir.'/*') ?: [],
            fn (string $path) => is_file($path) && basename($path) !== 'manifest.yaml',
        ));
        $listed = array_filter(
            [...array_keys($tests), ...array_keys($helpers)],
            fn (string $name) => !str_starts_with($name, self::WEB_PREFIX),
        );
        $webTests = (string) getenv('EVENTHUB_WEB_TESTS');
        foreach (array_keys($tests) as $name) {
            if (str_starts_with($name, self::WEB_PREFIX) && $webTests !== ''
                && !is_file($webTests.'/'.substr($name, strlen(self::WEB_PREFIX)))) {
                $errors[] = "$name: браузерного сценария нет в apps/web/tests.";
            }
        }
        foreach (array_diff($files, $listed) as $missing) {
            $errors[] = "$missing: файл есть в tests/, но отсутствует в манифесте.";
        }
        foreach (array_diff($listed, $files) as $extra) {
            $errors[] = "$extra: запись есть в манифесте, но файла в tests/ нет.";
        }
        if ($errors) {
            throw new \UnexpectedValueException("manifest.yaml не согласован с tests/:\n- ".implode("\n- ", $errors));
        }
        return new self($tests, $helpers);
    }

    /**
     * @return list<string>
     */
    private static function testErrors(string $name, mixed $test): array
    {
        if (!is_array($test)) {
            return ["$name: ожидалось описание теста."];
        }
        $errors = [];
        if ($unknown = array_diff(array_keys($test), self::TEST_KEYS)) {
            $errors[] = "$name: неизвестные поля ".implode(', ', $unknown).'.';
        }
        $ids = $test['requirements'] ?? null;
        if (!is_array($ids) || !$ids || array_filter($ids, fn ($id) => !is_string($id) || !preg_match('/^[A-Z]+-[0-9]{3}$/D', $id))) {
            $errors[] = "$name: нужен непустой список ID требований.";
        }
        $env = $test['env'] ?? null;
        if (!is_array($env) || array_diff($env, self::ENVIRONMENTS)) {
            $errors[] = "$name: env — список из ".implode(', ', self::ENVIRONMENTS).'.';
        }
        if (!is_bool($test['ci'] ?? null)) {
            $errors[] = "$name: нужен признак ci: true|false.";
        }
        if (($test['ci'] ?? false) === true && (isset($test['external']) || array_intersect($env ?: [], ['bitrix', 'doubles', 'chaos', 'web']))) {
            $errors[] = "$name: в CI допустимы только тесты на db и export-fixture без внешнего сценария.";
        }
        if (str_starts_with($name, self::WEB_PREFIX)) {
            if (!preg_match('/\.(cjs|mjs)$/D', $name) || !in_array('web', $env ?: [], true)) {
                $errors[] = "$name: браузерный сценарий — .cjs или .mjs с окружением web.";
            }
        } elseif (!preg_match('/\.(php|sh)$/D', $name) && !isset($test['external'])) {
            $errors[] = "$name: адаптер запускает только .php и .sh; остальное — внешний сценарий (external).";
        }
        return $errors;
    }
}
