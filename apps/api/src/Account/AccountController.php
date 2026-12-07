<?php

namespace App\Account;

use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class AccountController
{
    public function __construct(
        private ConnectionFactory $connections,
        private AccountOrigin $origins,
        private AccountConfig $config,
    ) {
    }

    private function db(): \PDO
    {
        return $this->connections->connection();
    }

    public function create(Request $request): Response
    {
        $input = json_decode($request->getContent());
        $email = is_string($input->email ?? null) ? trim($input->email) : '';
        $password = $input->password ?? null;
        if ($request->getContentTypeFormat() !== 'json' || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || !is_string($password) || $password === '' || str_contains($email, "\r") || str_contains($email, "\n")) {
            return new Response('', 400);
        }
        $at = strrpos($email, '@');
        $email = substr($email, 0, $at + 1).strtolower(substr($email, $at + 1));
        $token = bin2hex(random_bytes(32));
        $sql = <<<'SQL'
            INSERT INTO accounts(email,password_hash,token_hash,expires_at,pending_token,available_at,verification_lang,verification_return_path)
            VALUES (?,?,?,now()+interval '60 minutes',?,now(),?,?)
            ON CONFLICT(email) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at,
                pending_token=excluded.pending_token, available_at=excluded.available_at,
                verification_lang=excluded.verification_lang, verification_return_path=excluded.verification_return_path
            WHERE accounts.verified_at IS NULL AND accounts.expires_at <= now()
            SQL;
        $this->db()->prepare($sql)->execute([$email, password_hash($password, PASSWORD_ARGON2ID), hash('sha256', $token), $token,
            isset($input->lang) ? ($input->lang === 'en' ? 'en' : 'ru') : null,
            isset($input->returnTo) ? self::returnPath($input->returnTo) : null]);
        return new Response('', 202);
    }

    public function confirm(Request $request): Response
    {
        $token = json_decode($request->getContent())->token ?? null;
        if ($request->getContentTypeFormat() !== 'json' || !is_string($token) || !preg_match('/^[0-9a-f]{64}$/D', $token)) {
            return new Response('', 400);
        }
        $update = $this->db()->prepare('UPDATE accounts SET verified_at=clock_timestamp(), token_hash=NULL,
            expires_at=NULL, pending_token=NULL, available_at=NULL,verification_lang=NULL,verification_return_path=NULL
            WHERE token_hash=? AND verified_at IS NULL AND expires_at > clock_timestamp()');
        $update->execute([hash('sha256', $token)]);
        return new Response('', $update->rowCount() === 1 ? 204 : 400);
    }

    public function recovery(Request $request, string $operation): Response
    {
        $origin = $this->origins->forBrowser($request->headers->all('origin'));
        $headers = ['Cache-Control' => 'private, no-store','Vary' => 'Origin'];
        if ($request->headers->has('origin') && $origin === null) {
            return new Response('', 403, $headers);
        }
        if ($origin !== null) {
            $headers += ['Access-Control-Allow-Origin' => $origin,'Access-Control-Allow-Credentials' => 'true'];
        }
        if ($request->isMethod('OPTIONS')) {
            return new Response('', 204, $headers + ['Access-Control-Allow-Methods' => 'POST','Access-Control-Allow-Headers' => 'Content-Type']);
        }
        if ($request->getContentTypeFormat() !== 'json') {
            return new Response('', 415, $headers);
        }
        $input = json_decode($request->getContent());
        $db = $this->db();
        if ($operation === 'request') {
            if (!$this->origins->permits($this->config->recoveryWebOrigin())) {
                return new Response('', 503, $headers);
            }
            $email = is_string($input->email ?? null) ? trim($input->email) : '';
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                return new Response('', 400, $headers);
            }
            $at = strrpos($email, '@') + 1;
            $email = substr($email, 0, $at).strtolower(substr($email, $at));
            $path = self::returnPath($input->returnTo ?? '/');
            $token = bin2hex(random_bytes(32));
            $db->prepare("INSERT INTO account_recovery(account_id,token_hash,pending_token,expires_at,available_at,lang,return_path)
                SELECT id,?,?,now()+interval '60 minutes',now(),?,? FROM accounts WHERE email=? AND verified_at IS NOT NULL
                ON CONFLICT(account_id) DO UPDATE SET token_hash=excluded.token_hash,pending_token=excluded.pending_token,
                expires_at=excluded.expires_at,available_at=excluded.available_at,lang=excluded.lang,return_path=excluded.return_path
                WHERE account_recovery.expires_at<=now()")->execute([hash('sha256', $token),$token,($input->lang ?? '') === 'en' ? 'en' : 'ru',$path,$email]);
            return new Response('', 202, $headers);
        }
        $token = $input->token ?? null;
        $password = $input->password ?? null;
        if (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/D', $token) || !is_string($password) || $password === '') {
            return new Response('', 400, $headers);
        }
        $db->beginTransaction();
        try {
            $take = $db->prepare('DELETE FROM account_recovery WHERE token_hash=? AND expires_at>clock_timestamp() RETURNING account_id');
            $take->execute([hash('sha256', $token)]);
            $account = $take->fetchColumn();
            if ($account === false) {
                $db->rollBack();
                return new Response('', 400, $headers);
            }
            $db->prepare('UPDATE accounts SET password_hash=? WHERE id=? AND verified_at IS NOT NULL')
                ->execute([password_hash($password, PASSWORD_ARGON2ID),$account]);
            $db->prepare('DELETE FROM account_sessions WHERE account_id=?')->execute([$account]);
            $db->commit();
            return new Response('', 204, $headers);
        } catch (\Throwable $error) {
            $db->rollBack();
            throw $error;
        }
    }

    private static function returnPath(mixed $path): string
    {
        if (!is_string($path) || strlen($path) > 2048) {
            return '/';
        }
        [$route,$fragment] = array_pad(explode('#', $path, 2), 2, null);
        if (!preg_match('~^/(?:(?:(?:(?:ru|en)/)?events/[a-z0-9-]+|me/events(?:/[a-z0-9-]+)?|organizer/events)/?)?(?:\?[^\\\\\x00-\x20\x7f]*)?$~D', $route)) {
            return '/';
        }
        if ($fragment === null || preg_match('~^[a-zA-Z0-9_-]+$~D', $fragment)) {
            return $path;
        }
        return preg_match('~^/me/events/[a-z0-9-]+/?(?:\?|$)~', $route)
            && preg_match('~^(?:cancel|withdraw)=[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$~D', $fragment) ? $path : '/';
    }

    public function page(Request $request): Response
    {
        $web = $this->config->webOrigin();
        $headers = ['Cache-Control' => 'private, no-store', 'Referrer-Policy' => 'no-referrer'];
        if (!$this->origins->permits($web) || strcasecmp(Request::create($web)->getHttpHost(), $request->getHttpHost()) === 0) {
            return new Response('', 503, $headers);
        }
        $query = $request->query->all();
        $context = http_build_query([
            'lang' => in_array($query['lang'] ?? null, ['ru', 'en'], true) ? $query['lang'] : null,
            'returnTo' => isset($query['returnTo']) ? self::returnPath($query['returnTo']) : null,
        ]);
        // Без фрагмента в Location браузер сам сохранит фрагмент исходной ссылки.
        return new Response('', 302, $headers + ['Location' => $web.'/confirm-email'.($context === '' ? '' : '?'.$context)]);
    }
}
