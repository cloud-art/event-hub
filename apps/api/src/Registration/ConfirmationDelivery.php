<?php

namespace App\Registration;

final class ConfirmationDelivery
{
    public function __construct(private \PDO $db, private string $smtp)
    {
    }

    public function deliverNext(): bool
    {
        // Фиксируем попытку до вызова SMTP. После остановки процесса задание снова доступно через минуту.
        $job = $this->db->query(<<<'SQL'
            WITH next AS (
                SELECT registration_id, delivery_key FROM registration_confirmations
                WHERE sent_at IS NULL AND available_at <= statement_timestamp()
                ORDER BY available_at, registration_id LIMIT 1 FOR UPDATE SKIP LOCKED
            ), claimed AS (
                UPDATE registration_confirmations c SET attempts = attempts + 1,
                    available_at = statement_timestamp() + interval '1 minute'
                FROM next WHERE c.registration_id = next.registration_id AND c.delivery_key = next.delivery_key
                RETURNING c.registration_id, c.delivery_key, c.attempts, c.change_recipient, c.change_details,c.booker_group_notice
            )
            SELECT r.id, r.email, e.content->>'title' AS title, e.stream_url, claimed.delivery_key, claimed.attempts,
                claimed.change_recipient, claimed.change_details,claimed.booker_group_notice
            FROM claimed JOIN registrations r ON r.id = claimed.registration_id
            JOIN registration_groups g ON g.id = r.group_id JOIN events e ON e.id = g.event_id
            SQL)->fetch(\PDO::FETCH_ASSOC);
        if (!$job) {
            return false;
        }

        $confirmation = $job['delivery_key'] === 'confirmation';
        $recipient = $confirmation ? $job['email'] : $job['delivery_key'];
        $messageId = $confirmation ? 'registration-'.$job['id'] : 'cancel-'.$job['id'].'-'.hash('sha256', $recipient);
        $subject = $confirmation ? 'Запись подтверждена' : 'Запись отменена';
        $text = $confirmation ? 'Вы записаны на мероприятие «'.$job['title'].'».'
            : 'Запись участника '.$job['email'].' на мероприятие «'.$job['title'].'» отменена.';
        if ($confirmation && $job['stream_url'] !== null) {
            $text .= "\nСсылка на трансляцию: ".$job['stream_url'];
        }
        if ($job['booker_group_notice']) {
            $text = 'Записи вашей группы на мероприятие «'.$job['title'].'» отменены.';
        }
        if ($job['change_recipient'] !== null) {
            $recipient = $job['change_recipient'];
            $messageId = 'event-change-'.hash('sha256', $job['delivery_key']);
            $subject = 'Изменение мероприятия';
            $text = 'Новые данные мероприятия: '.$job['change_details'].'.';
        }
        $error = RegistrationMail::send($this->smtp, $recipient, $subject, $text, $messageId);
        $ok = $error === null;
        $sql = $ok ? 'sent_at = statement_timestamp(), last_error = NULL'
            : "available_at = statement_timestamp() + interval '15 seconds', last_error = ?";
        $args = $ok ? [] : [$error];
        $this->db->prepare("UPDATE registration_confirmations SET $sql WHERE registration_id = ? AND delivery_key = ? AND attempts = ? AND sent_at IS NULL")
            ->execute([...$args, $job['id'], $job['delivery_key'], $job['attempts']]);
        if (!$ok) {
            fprintf(STDERR, "Не удалось отправить письмо: %s.\n", $error);
        }
        return true;
    }
}
