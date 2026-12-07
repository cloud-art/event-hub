<?php

// Сверка SQL-текста модуля Registration до и после переноса (refactor-api-registration-module).
// php sql-fragments.php <каталог-до> <каталог-после>: в каталогах — файлы модуля с путями относительно apps/api.
// Фрагмент — строковый литерал PHP (в кавычках, heredoc, nowdoc или часть строки с подстановкой), в котором есть
// ключевое слово SQL. Сравниваются: (1) отсортированные наборы фрагментов всех файлов побайтно;
// (2) порядок фрагментов в каждом файле; для перенесённого кода — в паре «старый файл → новый файл».
// Код выхода 0 — тексты совпали.

$sql = '/\b(SELECT|INSERT|UPDATE|DELETE|WITH|SAVEPOINT|ROLLBACK|FOR UPDATE|FOR SHARE|RETURNING|ON CONFLICT|statement_timestamp|clock_timestamp|to_timestamp|interval)\b/';
$moved = [
    'bin/resolve-registration-owner.php' => 'src/Registration/ResolveRegistrationOwnerCommand.php',
    'bin/confirmations.php' => 'src/Registration/ConfirmationsCommand.php',
    'bin/registration-flags.php' => 'src/Registration/RegistrationFlagsCommand.php',
];
function fragments(string $file, string $pattern): array
{
    if (!is_file($file)) {
        return [];
    }
    $out = [];
    foreach (token_get_all(file_get_contents($file)) as $token) {
        if (is_array($token) && in_array($token[0], [T_CONSTANT_ENCAPSED_STRING, T_ENCAPSED_AND_WHITESPACE], true)
            && preg_match($pattern, $token[1])) {
            $out[] = $token[1];
        }
    }
    return $out;
}
function files(string $root): array
{
    $list = [];
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS)) as $path) {
        $list[] = substr((string) $path, strlen($root) + 1);
    }
    sort($list);
    return $list;
}
[$before, $after] = [rtrim($argv[1], '/'), rtrim($argv[2], '/')];
$all = array_values(array_unique([...files($before), ...files($after)]));
sort($all);
$ok = true;
$sets = [[], []];
echo "Файл | фрагментов до | после | порядок\n";
foreach ($all as $file) {
    $old = fragments("$before/$file", $sql);
    $new = fragments("$after/$file", $sql);
    $sets[0] = [...$sets[0], ...$old];
    $sets[1] = [...$sets[1], ...$new];
    if (isset($moved[$file])) {
        $target = fragments("$after/{$moved[$file]}", $sql);
        $same = $old === $target;
        printf("%s → %s | %d | %d | %s\n", $file, $moved[$file], count($old), count($target), $same ? 'совпадает' : 'РАЗЛИЧАЕТСЯ');
        $ok = $ok && $same;
        continue;
    }
    if (in_array($file, $moved, true)) {
        printf("%s | — | %d | сверен с прежним файлом\n", $file, count($new));
        continue;
    }
    $same = $old === $new;
    printf("%s | %d | %d | %s\n", $file, count($old), count($new), $same ? 'совпадает' : 'РАЗЛИЧАЕТСЯ');
    $ok = $ok && $same;
}
sort($sets[0]);
sort($sets[1]);
$equal = $sets[0] === $sets[1];
printf("Всего фрагментов: до %d, после %d; отсортированные наборы %s.\n", count($sets[0]), count($sets[1]), $equal ? 'совпадают побайтно' : 'РАЗЛИЧАЮТСЯ');
if (!$equal) {
    foreach (array_diff($sets[0], $sets[1]) as $lost) {
        echo "Только до:\n$lost\n";
    }
    foreach (array_diff($sets[1], $sets[0]) as $added) {
        echo "Только после:\n$added\n";
    }
}
echo 'SHA-256 отсортированного набора: до '.hash('sha256', implode("\0", $sets[0])).', после '.hash('sha256', implode("\0", $sets[1])).".\n";
exit($ok && $equal ? 0 : 1);
