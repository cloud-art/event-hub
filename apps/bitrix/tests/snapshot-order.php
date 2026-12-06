<?php

if (PHP_SAPI !== 'cli' || getenv('ISOLATED_AUDIT_TEST') !== '1' || (int)ini_get('zend.assertions') !== 1) exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';
\Bitrix\Main\Loader::includeModule('iblock');
$module = '/www/local/modules/eventhub.content';
require_once "$module/export-snapshot.php";
require_once "$module/export.php";
$db = \Bitrix\Main\Application::getConnection();

if (($argv[1] ?? '') === 'reader') {
    $db->queryExecute('SET timestamp=2100000000');
    $version = eventHubBeginSnapshot($db, true);
    fwrite(STDOUT, "$version\n");
    if (trim((string)fgets(STDIN)) !== 'read') exit(2);
    echo json_encode(eventHubExportRows($version), JSON_THROW_ON_ERROR), "\n";
    $db->queryExecute('ROLLBACK');
    exit;
}

$before = array_column(eventHubExportRows(1), null, 'id');
$ids = [];
foreach (['print-workshop','anna-belova','print-studio','city-archive'] as $key) {
    $ids[$key] = CIBlockElement::GetList([], ['=XML_ID'=>$key], false, false, ['ID','IBLOCK_ID','NAME','ACTIVE'])->Fetch();
    assert($ids[$key] && $ids[$key]['ACTIVE'] === 'Y');
}
$card = $ids['print-studio'];
$assign = $before['print-studio']['organizerId'];
$newAssign = $assign === '22' ? '23' : '22';
$reader = proc_open([PHP_BINARY,'-d','short_open_tag=On','-d','zend.assertions=1',__FILE__,'reader'],
    [['pipe','r'],['pipe','w'],STDERR], $pipes);
$restore = false;
try {
    $oldVersion = (int)fgets($pipes[1]);
    assert($oldVersion > EVENTHUB_EXPORT_BASE);
    $write = static function (bool $restore) use ($db,$ids,$card,$assign,$newAssign) {
        $db->startTransaction();
        try {
            foreach ($ids as $key=>$row) {
                $fields = $key === 'city-archive' ? ['ACTIVE'=>$restore ? 'Y' : 'N']
                    : ['NAME'=>$restore ? $row['NAME'] : "snapshot-$key"];
                $element = new CIBlockElement();
                if (!$element->Update($row['ID'], $fields)) throw new RuntimeException($element->LAST_ERROR);
            }
            CIBlockElement::SetPropertyValuesEx($card['ID'], $card['IBLOCK_ID'], ['ORGANIZER_ID'=>$restore ? ($assign ?? false) : $newAssign]);
            $db->commitTransaction();
        } catch (Throwable $error) {
            $db->rollbackTransaction();
            throw $error;
        }
    };
    $write(false);
    $restore = true;
    // Второй полный экспорт должен завершиться, пока первый ещё не прочитал карточки.
    exec('timeout 12 '.escapeshellarg(PHP_BINARY).' -d short_open_tag=On '.escapeshellarg("$module/export.php"), $lines, $rc);
    assert($rc === 0);
    $later = implode("\n", $lines);
    $new = array_column(json_decode($later,true,flags:JSON_THROW_ON_ERROR),null,'id');
    $version = $new['print-studio']['assignmentVersion'];
    assert(is_int($version) && $version > $oldVersion);
    assert($new['print-studio']['venue'] === 'snapshot-print-workshop' && in_array('snapshot-anna-belova',$new['print-studio']['speakers'],true));
    assert($new['print-studio']['organizerId'] === $newAssign && $new['print-studio']['title'] === 'snapshot-print-studio');
    assert($new['city-archive']['publicationOnly'] && !$new['city-archive']['published']);
    fwrite($pipes[0], "read\n");
    $earlier = trim(stream_get_contents($pipes[1]));
    $old = array_column(json_decode($earlier,true,flags:JSON_THROW_ON_ERROR),null,'id');
    foreach ($old as &$row) {
        assert($row['assignmentVersion'] === $oldVersion);
        $row['assignmentVersion'] = 1;
    }
    unset($row);
    assert($old === $before);
    exec('timeout 12 '.escapeshellarg(PHP_BINARY).' -d short_open_tag=On '.escapeshellarg("$module/export.php").' '.(int)$card['ID'], $one, $rc);
    assert($rc === 0 && json_decode(implode("\n",$one),true,flags:JSON_THROW_ON_ERROR)[0]['assignmentVersion'] === 0);
    eventHubInstallExportCounter($db);
    assert((int)$db->query('SELECT version FROM eventhub_export_counter WHERE singleton=1')->fetch()['version'] === $version);
    echo $earlier, "\n", $later, "\n";
} finally {
    fclose($pipes[0]);
    fclose($pipes[1]);
    $status = proc_close($reader);
    if ($restore) $write(true);
    assert($status === 0);
}
