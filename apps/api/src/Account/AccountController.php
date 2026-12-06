<?php

namespace App\Account;

use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class AccountController
{
    private function db(): \PDO
    {
        return new \PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'));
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
        $origin = AccountOrigin::browserOrigin($request->headers->all('origin'));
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
            if (!AccountOrigin::allowed((string)getenv('ACCOUNT_RECOVERY_WEB_ORIGIN'))) {
                return new Response('', 503, $headers);
            }
            $email = $input->email ?? null;
            if (!is_string($email) || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
                return new Response('', 400, $headers);
            }
            $at = strrpos($email, '@');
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

    public function page(): Response
    {
        $nonce = base64_encode(random_bytes(18));
        return new Response(<<<HTML
            <!doctype html><html lang="ru"><meta charset="utf-8"><title>Подтверждение email</title>
            <p role="status"></p><button type="button" hidden>Попробовать ещё раз</button>
            <script nonce="$nonce">
            const token = location.hash.slice(1);
            history.replaceState(null, '', location.pathname);
            const retry = document.querySelector('button');
            const status = document.querySelector('[role=status]');
            async function confirmEmail() {
                retry.hidden = true;
                status.textContent = 'Подтверждаем email…';
                try {
                    const r = await fetch('/api/v1/accounts/confirm-email', {method:'POST',
                        headers:{'Content-Type':'application/json'}, body:JSON.stringify({token}),
                        signal:AbortSignal.timeout(10000)});
                    if (r.status !== 204 && r.status !== 400) throw Error();
                    status.textContent = r.status === 204 ? 'Email подтверждён.' : 'Ссылка недействительна.';
                } catch { retry.hidden = false; status.textContent = 'Не удалось подтвердить email. Попробуйте ещё раз.'; }
            }
            retry.onclick = confirmEmail;
            if (/^[0-9a-f]{64}$/.test(token)) confirmEmail();
            else status.textContent = 'Ссылка недействительна.';
            </script></html>
            HTML, 200, ['Cache-Control' => 'no-store', 'Referrer-Policy' => 'no-referrer',
                'Content-Security-Policy' => "default-src 'none'; script-src 'nonce-$nonce'; connect-src 'self'; frame-ancestors 'none'"]);
    }
}
