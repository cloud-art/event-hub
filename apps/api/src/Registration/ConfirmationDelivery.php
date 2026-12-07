<?php

namespace App\Registration;

use App\Account\AccountConfig;
use App\Account\AccountOrigin;

/**
 * Доставка писем записи: подтверждение (со ссылкой на трансляцию), уведомление об отмене и об изменении мероприятия.
 *
 * Фоновый процесс — ConfirmationsCommand (bin/confirmations.php). Проверку публичного адреса API и отправку
 * по SMTP выполняют сервисы AccountOrigin и RegistrationMail; без них (прямой вызов из тестов с двумя
 * аргументами) класс создаёт их сам с той же конфигурацией окружения.
 */
final class ConfirmationDelivery
{
    public const RETRIES_PENDING_STREAM_TOKEN = true;

    private AccountOrigin $origins;
    private RegistrationMail $mail;

    public function __construct(private \PDO $db, private string $smtp, ?AccountOrigin $origins = null, ?RegistrationMail $mail = null)
    {
        $this->origins = $origins ?? new AccountOrigin(new AccountConfig());
        $this->mail = $mail ?? new RegistrationMail();
    }

    public function deliverNext(): bool
    {
        // Фиксируем попытку до вызова SMTP. После остановки процесса задание снова доступно через минуту.
        $job = $this->db->query(<<<'SQL'
            WITH next AS (
                SELECT c.registration_id, c.delivery_key FROM registration_confirmations c
                JOIN registrations r ON r.id=c.registration_id JOIN registration_groups g ON g.id=r.group_id
                WHERE c.sent_at IS NULL AND c.available_at <= statement_timestamp()
                    AND (c.delivery_key <> 'confirmation' OR r.cancelled_at IS NULL)
                    AND (c.change_recipient IS NULL OR NOT EXISTS (
                        SELECT FROM registration_confirmations p JOIN registrations pr ON pr.id=p.registration_id
                        JOIN registration_groups pg ON pg.id=pr.group_id
                        WHERE p.sent_at IS NULL AND lower(p.change_recipient)=lower(c.change_recipient)
                            AND pg.event_id=g.event_id
                            AND (coalesce(p.enqueue_order,0),p.created_at,p.delivery_key)
                                < (coalesce(c.enqueue_order,0),c.created_at,c.delivery_key)
                    ))
                ORDER BY c.available_at, c.registration_id LIMIT 1 FOR UPDATE OF c SKIP LOCKED
            ), claimed AS (
                UPDATE registration_confirmations c SET attempts = attempts + 1,
                    available_at = statement_timestamp() + interval '1 minute'
                FROM next WHERE c.registration_id = next.registration_id AND c.delivery_key = next.delivery_key
                RETURNING c.registration_id, c.delivery_key, c.attempts, c.change_recipient, c.change_details,c.booker_group_notice
            )
            SELECT r.id, r.email, e.content->>'title' AS title, claimed.delivery_key, claimed.attempts,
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
        if ($confirmation) {
            $current = $this->db->prepare("SELECT e.stream_url IS NOT NULL AS has_stream
                FROM registration_confirmations c JOIN registrations r ON r.id=c.registration_id
                JOIN registration_groups g ON g.id=r.group_id JOIN events e ON e.id=g.event_id
                WHERE r.id=? AND r.cancelled_at IS NULL AND c.delivery_key='confirmation'
                    AND c.sent_at IS NULL AND c.attempts=?");
            $current->execute([$job['id'], $job['attempts']]);
            if (!$registration = $current->fetch(\PDO::FETCH_ASSOC)) {
                return true;
            }
            if ($registration['has_stream']) {
                $origin = (string) getenv('ACCOUNT_API_ORIGIN');
                if (!$this->origins->permits($origin)) {
                    throw new \RuntimeException('Для ссылки на трансляцию нужен публичный адрес API.');
                }
                $grant = $this->db->prepare("WITH pending AS (
                    UPDATE registration_confirmations SET pending_stream_token=coalesce(pending_stream_token, ?)
                    WHERE registration_id=? AND delivery_key='confirmation' AND attempts=? AND sent_at IS NULL
                    RETURNING registration_id,pending_stream_token
                ), issued AS (
                    INSERT INTO registration_stream_grants(token_hash,registration_id)
                    SELECT encode(sha256(convert_to(pending_stream_token,'UTF8')),'hex'),registration_id FROM pending
                    ON CONFLICT (token_hash) DO NOTHING
                ) SELECT pending_stream_token FROM pending");
                $grant->execute([bin2hex(random_bytes(32)), $job['id'], $job['attempts']]);
                if (($token = $grant->fetchColumn()) === false) {
                    return true;
                }
                $text .= "\nСсылка на трансляцию: ".$origin.'/api/v1/registration-stream#'.$token;
            }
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
        $error = $this->mail->deliver($this->smtp, $recipient, $subject, $text, $messageId);
        $ok = $error === null;
        $sql = $ok ? 'sent_at = statement_timestamp(), last_error = NULL, pending_stream_token = NULL'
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
