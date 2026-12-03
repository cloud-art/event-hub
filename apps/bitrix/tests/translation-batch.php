<?php

use App\Content\EventBatch;

require dirname(__DIR__, 2).'/api/src/Content/EventBatch.php';
$ru = ['id'=>'lesson', 'published'=>true, 'title'=>'Занятие', 'description'=>'Описание', 'city'=>'Москва',
    'venue'=>'Музей', 'theme'=>'История', 'program'=>['Введение','Практика'], 'speakers'=>['Анна','Иван'],
    'startsAt'=>'2027-01-02T10:00:00+03:00', 'timezone'=>'Europe/Moscow'];
$en = ['title'=>'Lesson', 'description'=>'Description', 'city'=>'Moscow', 'venue'=>'Museum', 'theme'=>'History',
    'program'=>[null,'Practice'], 'speakers'=>['Anna',null]];
$parse = fn ($row) => EventBatch::parse(json_encode([$row], JSON_THROW_ON_ERROR));
foreach ([$ru, $ru + ['translations'=>['en'=>$en]]] as $row) {
    if ($parse($row) !== ['lesson'=>$row]) throw new RuntimeException('Изменились ID, оригинал или позиции перевода.');
}
foreach ([['program'=>['One','Two','Three']], ['speakers'=>[null,42]], ['streamUrl'=>'private']] as $invalid) {
    try {
        $parse($ru + ['translations'=>['en'=>$invalid]]);
    } catch (UnexpectedValueException) {
        continue;
    }
    throw new RuntimeException('Принят некорректный перевод.');
}
echo "Старый формат и частичный перевод приняты; некорректные поля отклонены.\n";
