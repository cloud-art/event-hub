<?php

// Сверка SQL-текста платёжного модуля до и после переноса (refactor-api-payments-module).
// php sql-fragments.php <каталог-до> <каталог-после>: файлы с путями относительно apps/api.
// Фрагмент — строковый литерал PHP (в кавычках, heredoc, nowdoc или часть строки с подстановкой) с ключевым словом SQL.
// Для heredoc/nowdoc берётся значение строки: отступ закрывающей метки удаляется из каждой строки, как это делает PHP,
// поэтому перенос того же heredoc внутрь метода с большим отступом не считается изменением (а изменение текста — считается).
// Сравниваются: (1) отсортированные наборы фрагментов всех файлов побайтно; (2) порядок фрагментов в каждом файле,
// для перенесённого кода — в паре «старый файл → новый файл». Код выхода 0 — тексты совпали.

$sql = '/\b(SELECT|INSERT|UPDATE|DELETE|WITH|SAVEPOINT|ROLLBACK|FOR UPDATE|FOR SHARE|SKIP LOCKED|RETURNING|ON CONFLICT|statement_timestamp|clock_timestamp|to_timestamp|interval|jsonb|payload)\b/';
$moved = [];
foreach (array_slice($argv, 3) as $pair) {
    [$from, $to] = explode('=', $pair, 2);
    $moved[$from] = $to;
}
function fragments(string $file, string $pattern): array
{
    if (!is_file($file)) {
        return [];
    }
    $out = [];
    $tokens = token_get_all(file_get_contents($file));
    for ($i = 0, $n = count($tokens); $i < $n; $i++) {
        $t = $tokens[$i];
        if (is_array($t) && $t[0] === T_START_HEREDOC) {
            $parts = [];
            for ($j = $i + 1; !(is_array($tokens[$j]) && $tokens[$j][0] === T_END_HEREDOC); $j++) {
                $parts[] = $tokens[$j];
            }
            preg_match('/^[ \t]*/', $tokens[$j][1], $m);
            $indent = $m[0];
            foreach ($parts as $p) {
                if (is_array($p) && $p[0] === T_ENCAPSED_AND_WHITESPACE && preg_match($pattern, $p[1])) {
                    $out[] = preg_replace('/^'.preg_quote($indent, '/').'/m', '', $p[1]);
                }
            }
            $i = $j;
            continue;
        }
        if (is_array($t) && in_array($t[0], [T_CONSTANT_ENCAPSED_STRING, T_ENCAPSED_AND_WHITESPACE], true) && preg_match($pattern, $t[1])) {
            $out[] = $t[1];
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
    if (isset($moved[$file])) {
        $target = fragments("$after/{$moved[$file]}", $sql);
        $sets[0] = [...$sets[0], ...$old];
        $same = $old === $target;
        printf("%s → %s | %d | %d | %s\n", $file, $moved[$file], count($old), count($target), $same ? 'совпадает' : 'РАЗЛИЧАЕТСЯ');
        $ok = $ok && $same;
        continue;
    }
    $sets[0] = [...$sets[0], ...$old];
    $sets[1] = [...$sets[1], ...$new];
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
