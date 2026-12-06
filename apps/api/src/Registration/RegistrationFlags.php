<?php

namespace App\Registration;

use GuzzleHttp\Client;
use GuzzleHttp\Psr7\HttpFactory;
use Symfony\Component\Cache\Adapter\ArrayAdapter;
use Symfony\Component\Cache\Psr16Cache;
use Unleash\Client\Configuration\UnleashContext;
use Unleash\Client\UnleashBuilder;

final class RegistrationFlags
{
    public function __construct(private \PDO $db)
    {
    }

    public function sync(string $url, string $token): void
    {
        if ($token === '') {
            throw new \RuntimeException('Не задан токен Unleash');
        }
        $response = (new Client())->get($url, ['headers' => ['Authorization' => $token, 'UNLEASH-APPNAME' => 'eventhub'],
            'timeout' => 5, 'allow_redirects' => false]);
        if ($response->getStatusCode() !== 200) {
            throw new \RuntimeException('Нет конфигурации Unleash');
        }
        $body = (string) $response->getBody();
        $data = json_decode($body, true, flags: JSON_THROW_ON_ERROR);
        if (!is_array($data['features'] ?? null) || !array_is_list($data['features'])) {
            throw new \UnexpectedValueException('Неверный снимок Unleash');
        }
        $this->db->prepare('INSERT INTO registration_flag_snapshot VALUES (true, ?) ON CONFLICT(singleton)
            DO UPDATE SET config=excluded.config')->execute([$body]);
    }

    public function allowed(string $accountId, string $email, bool $paid = false): bool
    {
        $snapshot = $this->db->query('SELECT config FROM registration_flag_snapshot WHERE singleton')->fetchColumn();
        if (!$snapshot) {
            return false;
        }
        $sdk = UnleashBuilder::create()->withAppName('eventhub')->withInstanceId('api')
            ->withAppUrl('http://unleash:4242/api')->withHttpClient(new Client())->withRequestFactory(new HttpFactory())
            ->withFetchingEnabled(false)->withAutomaticRegistrationEnabled(false)->withMetricsEnabled(false)
            ->withCacheHandler(new Psr16Cache(new ArrayAdapter()))->withBootstrap($snapshot)->build();
        $context = new UnleashContext(currentUserId: $accountId);
        $prefix = $paid ? 'paid-registration-' : 'free-registration-';
        if ($sdk->isEnabled($prefix.'public', $context)) {
            return true;
        }
        $domains = array_map('trim', explode(',', strtolower((string) getenv('REGISTRATION_EMPLOYEE_DOMAINS'))));
        $domain = strtolower(substr(strrchr($email, '@') ?: '', 1));
        return $domain !== '' && in_array($domain, $domains, true) && $sdk->isEnabled($prefix.'staff', $context);
    }
}
