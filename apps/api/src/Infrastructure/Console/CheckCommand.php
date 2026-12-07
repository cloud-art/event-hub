<?php

namespace App\Infrastructure\Console;

use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Проверка локального каталога (make check): источник, API, каталог и страница мероприятия. Прежний bin/check.php.
 */
#[AsCommand('eventhub:check', 'Проверить источник, API, каталог и страницу мероприятия локального стенда')]
final class CheckCommand extends Command
{
    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $this->get('http://source/events.json', 'Источник');
            $events = json_decode($this->get('http://api:8080/api/v1/events', 'API'), true, flags: JSON_THROW_ON_ERROR);
            if (!isset($events[0]['id'])) {
                throw new \RuntimeException('Импорт: нет опубликованных мероприятий.');
            }
            $path = '/events/'.rawurlencode($events[0]['id']);
            $event = json_decode($this->get('http://api:8080/api/v1'.$path, 'API мероприятия'), true, flags: JSON_THROW_ON_ERROR);
            if (!str_contains($this->get('http://web:3000/', 'Каталог'), 'href="'.$path.'"')) {
                throw new \RuntimeException('Каталог: нет ссылки на импортированное мероприятие.');
            }
            if (!str_contains($this->get('http://web:3000'.$path, 'Страница мероприятия'), htmlspecialchars($event['title']))) {
                throw new \RuntimeException('Страница мероприятия: нет импортированного названия.');
            }
            $output->writeln('Источник, API, каталог и страница мероприятия доступны.', OutputInterface::OUTPUT_RAW);
        } catch (\Throwable $error) {
            Stderr::of($output)->writeln($error->getMessage(), OutputInterface::OUTPUT_RAW);
            return 1;
        }
        return 0;
    }

    private function get(string $url, string $step): string
    {
        $body = @file_get_contents($url, false, stream_context_create(['http' => ['timeout' => 8]]));
        if ($body === false) {
            throw new \RuntimeException("$step: нет ответа от $url");
        }
        return $body;
    }
}
