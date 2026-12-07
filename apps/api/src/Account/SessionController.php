<?php

namespace App\Account;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class SessionController
{
    public function __construct(private ConnectionFactory $connections, private AccountOrigin $origins)
    {
    }

    public function handle(Request $request, string $client, string $operation): Response
    {
        $browser = $client === 'browser';
        $headers = ['Cache-Control' => 'private, no-store'];
        if ($browser) {
            $headers['Vary'] = 'Origin';
            $origin = $this->origins->forBrowser($request->headers->all('origin'));
            if ($origin === null) {
                return new Response('', 403, $headers);
            }
            $headers += ['Access-Control-Allow-Origin' => $origin, 'Access-Control-Allow-Credentials' => 'true'];
            if ($operation === 'preflight') {
                return new Response('', 204, $headers + ['Access-Control-Allow-Methods' => 'POST, DELETE',
                    'Access-Control-Allow-Headers' => 'Content-Type']);
            }
        }
        $db = $this->connections->connection();
        $cookie = '__Host-eventhub';
        if ($operation === 'logout') {
            if ($browser) {
                $hash = hash('sha256', (string) $request->cookies->get($cookie));
                $delete = $db->prepare("DELETE FROM account_sessions WHERE client='browser' AND refresh_hash=?");
                $delete->execute([$hash]);
                if (!$delete->rowCount()) {
                    // Отдельный запрос видит историю ротации, завершившейся во время первого DELETE.
                    $db->prepare("DELETE FROM account_sessions WHERE client='browser' AND id IN
                        (SELECT session_id FROM session_refresh_history WHERE hash=?)")->execute([$hash]);
                }
                $response = new Response('', 204, $headers);
                $response->headers->clearCookie($cookie, '/', null, true, true, Cookie::SAMESITE_LAX);
                return $response;
            }
            $auth = $request->headers->get('Authorization', '');
            if (!preg_match('/^Bearer ([a-f0-9]{64})$/iD', $auth, $m)) {
                return new Response('', 401, $headers);
            }
            $delete = $db->prepare("DELETE FROM account_sessions WHERE client='token' AND access_hash=?
                AND access_until > clock_timestamp() AND expires_at > clock_timestamp()");
            $delete->execute([hash('sha256', $m[1])]);
            return new Response('', $delete->rowCount() ? 204 : 401, $headers);
        }

        $data = json_decode($request->getContent());
        $old = null;
        if ($operation === 'login') {
            $email = is_string($data->email ?? null) ? trim($data->email) : '';
            if ($request->getContentTypeFormat() !== 'json' || !filter_var($email, FILTER_VALIDATE_EMAIL)
                || !is_string($data->password ?? null) || $data->password === '') {
                return new Response('', 400, $headers);
            }
            $at = strrpos($email, '@') + 1;
            $account = $db->prepare('SELECT id,password_hash FROM accounts WHERE email=? AND verified_at IS NOT NULL');
            $account->execute([substr($email, 0, $at).strtolower(substr($email, $at))]);
            $row = $account->fetch(\PDO::FETCH_ASSOC);
            if (!$row || !password_verify($data->password, $row['password_hash'])) {
                return new Response('', 401, $headers);
            }
        } else {
            $secret = $browser ? $request->cookies->get($cookie) : ($data->refresh_token ?? null);
            if (!$browser && ($request->getContentTypeFormat() !== 'json' || !is_string($secret) || $secret === '')) {
                return new Response('', 400, $headers);
            }
            if (!is_string($secret) || !preg_match('/^[0-9a-f]{64}$/D', $secret)) {
                return new Response('', 401, $headers);
            }
            $old = hash('sha256', $secret);
        }

        $refresh = bin2hex(random_bytes(32));
        $access = $browser ? null : bin2hex(random_bytes(32));
        $accessHash = $browser ? null : hash('sha256', $access);
        $refreshHash = hash('sha256', $refresh);
        $returning = ' RETURNING id, extract(epoch FROM expires_at)::bigint AS deadline,
            ceil(extract(epoch FROM access_until - statement_timestamp()))::int AS ttl';
        $db->beginTransaction();
        try {
            if (isset($row)) {
                $current = $db->prepare('SELECT password_hash FROM accounts WHERE id=? AND verified_at IS NOT NULL FOR UPDATE');
                $current->execute([$row['id']]);
                if ($current->fetchColumn() !== $row['password_hash']) {
                    $db->rollBack();
                    return new Response('', 401, $headers);
                }
                $issue = $db->prepare("INSERT INTO account_sessions(account_id,client,access_hash,refresh_hash,access_until)
                    VALUES (?,?,?,?,statement_timestamp()+interval '15 minutes')".$returning);
                $issue->execute([$row['id'], $client, $accessHash, $refreshHash]);
            } else {
                // Блокировка строки при UPDATE сериализует обмены; повтор ищем отдельным запросом после ожидания.
                $issue = $db->prepare("UPDATE account_sessions SET refresh_hash=?,access_hash=?,
                    access_until=least(expires_at,statement_timestamp()+interval '15 minutes')
                    WHERE client=? AND refresh_hash=? AND expires_at > clock_timestamp()".$returning);
                $issue->execute([$refreshHash, $accessHash, $client, $old]);
            }
            $session = $issue->fetch(\PDO::FETCH_ASSOC);
            if (!$session) {
                if ($old !== null) {
                    $db->prepare('DELETE FROM account_sessions WHERE client=? AND id IN
                    (SELECT session_id FROM session_refresh_history WHERE hash=?)')->execute([$client, $old]);
                }
                $db->commit();
                return new Response('', 401, $headers);
            }
            if ($operation === 'refresh') {
                $db->prepare('INSERT INTO session_refresh_history(hash,session_id) VALUES (?,?)')->execute([$old, $session['id']]);
            }
            $db->commit();
        } catch (\Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        if (!$browser) {
            return new JsonResponse(['access_token' => $access, 'refresh_token' => $refresh, 'expires_in' => $session['ttl']], 200, $headers);
        }
        $response = new Response('', 204, $headers);
        $response->headers->setCookie(Cookie::create(
            $cookie,
            $refresh,
            (int) $session['deadline'],
            '/',
            null,
            true,
            true,
            false,
            Cookie::SAMESITE_LAX
        ));
        return $response;
    }
}
