<?php

if (PHP_SAPI !== 'cli') exit(2);
$_SERVER['DOCUMENT_ROOT'] = '/www';
require '/www/bitrix/modules/main/include/prolog_before.php';

try {
    $credentials = json_decode(getenv('REVIEW_CREDENTIALS'), true, flags: JSON_THROW_ON_ERROR);
    $email = $credentials['email'];
    $password = $credentials['password'];
    if (!preg_match('/^(local-organizer-[a-f0-9]{24})@example\.invalid$/D', $email, $parts)
        || !preg_match('/^[a-f0-9]{48}$/D', $password)) throw new RuntimeException();
    $login = $parts[1];
    $row = CUser::GetByLogin($login)->Fetch();
    if (!$row) {
        if (getenv('REVIEW_EXISTING') === '1') throw new RuntimeException();
        $user = new CUser();
        if (!$user->Add(['LOGIN'=>$login, 'EMAIL'=>$email, 'ACTIVE'=>'Y', 'GROUP_ID'=>[2],
            'PASSWORD'=>$password, 'CONFIRM_PASSWORD'=>$password])) throw new RuntimeException();
    }
    if ($USER->Login($login, $password, 'N') !== true || $USER->IsAdmin()
        || $USER->GetEmail() !== $email) throw new RuntimeException();
    // Битрикс добавляет группы голосования при первом входе обычного пользователя.
    foreach (array_diff($USER->GetUserGroupArray(), [2]) as $group) {
        $code = CGroup::GetByID($group)->Fetch()['STRING_ID'] ?? null;
        if (!in_array($code, ['RATING_VOTE','RATING_VOTE_AUTHORITY'], true)) throw new RuntimeException();
    }
    echo (int)$USER->GetID(), "\n";
} catch (Throwable $e) {
    fwrite(STDERR, "Не подтверждён обычный пользователь CMS с реквизитами организатора.\n");
    exit(1);
}
