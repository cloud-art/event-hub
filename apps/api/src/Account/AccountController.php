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
            INSERT INTO accounts(email,password_hash,token_hash,expires_at,pending_token,available_at)
            VALUES (?,?,?,now()+interval '60 minutes',?,now())
            ON CONFLICT(email) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at,
                pending_token=excluded.pending_token, available_at=excluded.available_at
            WHERE accounts.verified_at IS NULL AND accounts.expires_at <= now()
            SQL;
        $this->db()->prepare($sql)->execute([$email, password_hash($password, PASSWORD_ARGON2ID), hash('sha256', $token), $token]);
        return new Response('', 202);
    }

    public function confirm(Request $request): Response
    {
        $token = json_decode($request->getContent())->token ?? null;
        if ($request->getContentTypeFormat() !== 'json' || !is_string($token) || !preg_match('/^[0-9a-f]{64}$/D', $token)) {
            return new Response('', 400);
        }
        $update = $this->db()->prepare('UPDATE accounts SET verified_at=clock_timestamp(), token_hash=NULL,
            expires_at=NULL, pending_token=NULL, available_at=NULL
            WHERE token_hash=? AND verified_at IS NULL AND expires_at > clock_timestamp()');
        $update->execute([hash('sha256', $token)]);
        return new Response('', $update->rowCount() === 1 ? 204 : 400);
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
