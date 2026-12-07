<?php

namespace App\Registration;

use App\Infrastructure\Console\Stderr;
use App\Infrastructure\Database\ConnectionFactory;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * Связать спорную запись с подтверждённым аккаунтом с тем же email (bin/resolve-registration-owner.php).
 *
 * Аргументы проверяются до подключения к БД: неверный формат — подсказка и код 2;
 * запись не изменена — код 1; успех — код 0 без вывода.
 */
#[AsCommand('eventhub:resolve-registration-owner', 'Связать спорную запись с подтверждённым аккаунтом')]
final class ResolveRegistrationOwnerCommand extends Command
{
    public function __construct(private ConnectionFactory $connections)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addArgument('arguments', InputArgument::IS_ARRAY, 'REGISTRATION_UUID ACCOUNT_ID');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $argv = array_values((array) $input->getArgument('arguments'));
        if (count($argv) !== 2 || !preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', (string) $argv[0])
            || !preg_match('/^[1-9][0-9]{0,17}$/D', (string) $argv[1])) {
            Stderr::of($output)->writeln('resolve-registration-owner.php REGISTRATION_UUID ACCOUNT_ID', OutputInterface::OUTPUT_RAW);
            return 2;
        }
        $db = $this->connections->connection();
        $resolve = $db->prepare('UPDATE registrations r SET participant_account_id=a.id,ownership_disputed=false
    FROM accounts a WHERE r.id=? AND a.id=? AND r.ownership_disputed AND r.participant_account_id IS NULL
    AND a.verified_at IS NOT NULL AND lower(r.email COLLATE "C")=lower(a.email COLLATE "C")');
        $resolve->execute([$argv[0], $argv[1]]);
        if ($resolve->rowCount() !== 1) {
            Stderr::of($output)->writeln('Принадлежность записи не изменена.', OutputInterface::OUTPUT_RAW);
            return 1;
        }
        return 0;
    }
}
