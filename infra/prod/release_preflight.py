"""Допуск обновления. Рабочая БД используется только для чтения."""
import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import time
import uuid
from contextlib import contextmanager, ExitStack
from pathlib import Path


_held = {}
_LOCK_ROOT = Path("/var/tmp")


@contextmanager
def guard(project):
    if not re.fullmatch(r"eventhub-prod(?:-[a-z0-9-]+)?", project):
        raise RuntimeError("Некорректное имя промышленного проекта.")
    # Общий путь хоста, независимо от checkout и пользователя. Второму владельцу отказ.
    root = _LOCK_ROOT / ("release-" + project)
    root.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise RuntimeError("Каталог блокировки не принадлежит оператору или открыт другим.")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Уже выполняется выпуск или откат этого проекта.") from None
        _held[project] = (os.getpid(), root)
        try:
            yield root
        finally:
            del _held[project]
    finally:
        os.close(fd)


def _docker(stage, *args, timeout=30, **io):
    try:
        return subprocess.run(["docker", *args], check=True, timeout=timeout,
                              stdout=io.pop("stdout", subprocess.PIPE),
                              stderr=subprocess.DEVNULL, **io).stdout
    except (OSError, subprocess.SubprocessError):
        # stderr может содержать значения строк из резервной копии.
        raise RuntimeError("Не пройдена проверка: " + stage) from None


_ID = r"sha256:[0-9a-f]{64}"
_GIB = 1024**3
LIVE_PGOPTIONS = "-c lock_timeout=1s -c statement_timeout=5s"
# SHA-256 вывода sha256sum по файлам 001..033 в порядке имени.
_BASE_033 = "718bdb74c39cedd6f83635c9c09106f29c62f5debaf65eab9d78d11960bb7d8e"
# Режимы, совместимые с блокировкой миграции, от слабой к сильной.
# Неизвестный режим рабочей БД не входит ни в один список допуска.
_COMPATIBLE = {
    "ACCESS SHARE": ("AccessShareLock", "RowShareLock", "RowExclusiveLock", "ShareUpdateExclusiveLock",
                     "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock"),
    "SHARE ROW EXCLUSIVE": ("AccessShareLock", "RowShareLock"),
    "ACCESS EXCLUSIVE": (),
}
_REVIEWED = {
    "034_event_change_delivery_order.sql": (
        "4372392548245343114c046fbf0ebec74cd2828ca6228b08cb616f23336100b5", {"registration_confirmations": "ACCESS EXCLUSIVE"}),
    "035_group_owner_locks.sql": (
        "b590df0d52e725fd3581bcdd49fab6173e2f599ce4c7ca25b86e78d9e29150ff", {"registration_groups": "SHARE ROW EXCLUSIVE"}),
    "039_registration_stream_grants.sql": (
        "a5e7639fef5dc89ffae6e1303dc15208b8e35739e80ed18afaadd2624b239695", {"registrations": "SHARE ROW EXCLUSIVE"}),
    "046_payment_send_permission.sql": (
        "7207dc788fe4f7396f020c8668b04fd76733318a599628a5ba4a21d867b55327",
        {"paid_payment_attempts": "ACCESS EXCLUSIVE", "paid_hold_requests": "ACCESS SHARE"}),
    "047_historical_payment_review.sql": (
        "3742ffd3060bf7276909504415c8323ce2a54d20fa9f24247994623f1fb84ef1", {"payment_refunds": "SHARE ROW EXCLUSIVE"}),
    "048_confirmation_pending_stream_token.sql": (
        "0e61ddeac38a05c3f601d2e2d9827a0fd07b71d61811454d5f0a0b0dbc0bc295", {"registration_confirmations": "ACCESS EXCLUSIVE"}),
    "049_hold_accepted_paid_outcome.sql": (
        "1282b149c0ae8d1f181d150cd2d22017a35a3fda8ca94e5d7a5eae49aac0083a", {"paid_hold_requests": "ACCESS EXCLUSIVE"}),
}


def _capacity(size, free_backup, free_docker, available_ram):
    # Это нижние пороги допуска, а не измеренный бюджет конкретного сайта.
    # Предполагаем худший случай: архив и том на одном файловом разделе.
    if min(free_backup, free_docker) < 3 * size + 2 * _GIB:
        raise RuntimeError("Недостаточно места для архива, восстановления и второй версии.")
    if available_ram < 2 * _GIB:
        raise RuntimeError("Для второго комплекта недостаточно доступной памяти.")


def _expansion(applied, files):
    """Вернуть цели проверок блокировки; неизвестные пакеты запрещены."""
    for name, digest in applied.items():
        if name not in files or files[name]["digest"] != digest:
            raise RuntimeError("Изменена или удалена ранее применённая миграция.")
    pending = sorted(files.keys() - applied.keys())
    if not applied or (pending and pending[0] <= max(applied)):
        raise RuntimeError("Неподдерживаемая последовательность миграций.")
    if not pending:
        return {}
    if any(n not in _REVIEWED and n[:3] in {r[:3] for r in _REVIEWED} for n in pending):
        raise RuntimeError("Не подтверждено имя проверенной миграции.")
    if any(n in _REVIEWED for n in pending):
        chain = list(_REVIEWED)
        base = sorted(n for n in applied if n < chain[0])
        manifest = "".join(f"{applied[n]}  {n}\n" for n in base)
        prior = sorted(applied.keys() - set(base))
        if (len(base) != 33 or any(not re.fullmatch(r"[0-9a-f]{64}", applied[n]) for n in base)
                or hashlib.sha256(manifest.encode()).hexdigest() != _BASE_033
                or prior + pending != chain[:len(prior) + len(pending)]
                or any(applied[n] != _REVIEWED[n][0] for n in prior)
                or any(files[n]["digest"] != _REVIEWED[n][0]
                       or hashlib.sha256(files[n]["sql"].encode()).hexdigest() != _REVIEWED[n][0]
                       for n in pending)):
            raise RuntimeError("Не подтверждены предшественник или состав проверенных миграций.")
        targets = {}
        for n in pending:
            for table, mode in _REVIEWED[n][1].items():
                if table not in targets or len(_COMPATIBLE[mode]) < len(_COMPATIBLE[targets[table]]):
                    targets[table] = mode
        return targets
    if len(pending) != 1:
        raise RuntimeError("Неподдерживаемая последовательность миграций.")
    sql = files[pending[0]]["sql"]
    # Не разбирать произвольный SQL: узкая грамматика без комментариев, литералов,
    # DEFAULT, ограничений, выражений и дополнительных команд.
    match = re.fullmatch(r"\s*ALTER\s+TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+"
                         r"ADD\s+COLUMN\s+[a-z_][a-z0-9_]*\s+"
                         r"(?:text|integer|bigint|boolean|date|timestamptz|uuid)\s*;\s*",
                         sql, re.ASCII | re.IGNORECASE)
    if not match:
        raise RuntimeError("Не доказано безопасное расширение схемы.")
    return {match[1].lower(): "ACCESS EXCLUSIVE"}


_FILES = r"""
$files=[];
foreach(glob('migrations/*.sql') as $f) {
    $files[basename($f)]=['digest'=>hash_file('sha256',$f),'sql'=>file_get_contents($f)];
}
echo json_encode($files,JSON_THROW_ON_ERROR);
"""

_PROBE = r"""
require 'vendor/autoload.php';
$db=new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD'));
$kernel=new App\Kernel('prod',false);
$email=getenv('PROBE_EMAIL');
$read=$db->prepare('SELECT pending_token,verified_at FROM accounts WHERE email=?');
$read->execute([$email]); $row=$read->fetch(PDO::FETCH_ASSOC);
$create=getenv('PROBE_OP')==='create';
if ($create ? ($row!==false) : empty($row['pending_token'])) exit(1);
$path=$create?'accounts':'accounts/confirm-email';
$data=$create?['email'=>$email,'password'=>bin2hex(random_bytes(24))]:['token'=>$row['pending_token']];
$req=Symfony\Component\HttpFoundation\Request::create('/api/v1/'.$path,'POST',server:[
    'CONTENT_TYPE'=>'application/json','HTTPS'=>'on'],content:json_encode($data));
if ($kernel->handle($req)->getStatusCode()!==($create?202:204)) exit(2);
$read->execute([$email]); $row=$read->fetch(PDO::FETCH_ASSOC);
if (!$row || ($create ? empty($row['pending_token']) : empty($row['verified_at']))) exit(3);
"""

_PAID_PROBE = r"""
require 'vendor/autoload.php';
$db=new PDO(getenv('DB_DSN'),getenv('DB_USER'),getenv('DB_PASSWORD'));
$event=getenv('PROBE_EVENT');
$payment=getenv('PROBE_PAYMENT');
$amount=['value'=>'5.10','currency'=>'RUB'];
$emails=["a-$event@example.invalid","b-$event@example.invalid"];
$rows=array_map(fn($email)=>['name'=>'Участник','email'=>$email,'mode'=>'hall'], $emails);
$read=function($sql,...$params) use ($db) {
    $q=$db->prepare($sql);
    $q->execute($params);
    return $q->fetchAll(PDO::FETCH_COLUMN);
};
if (getenv('PROBE_OP')==='reserve') {
    if ($read('SELECT id FROM events WHERE id=?',$event)) exit(1);
    (new App\Content\EventProjection($db))->import([['id'=>$event,'published'=>true,'format'=>'onsite',
        'hallCapacity'=>2,'price'=>'2.55','registrationOpensAt'=>gmdate('c',time()-3600),
        'startsAt'=>gmdate('c',time()+86400)]]);
    $service=new App\Registration\PaidHold($db);
    $hold=$service->reserve($event,$event,'order',$rows);
    $response=new GuzzleHttp\Psr7\Response(200,[],json_encode([
        'id'=>$payment,'metadata'=>['order_id'=>$hold],'amount'=>$amount,'status'=>'pending']));
    $mock=new GuzzleHttp\Handler\MockHandler([$response]);
    $payments=new App\Registration\GroupPayment($db,new GuzzleHttp\Client(['handler'=>$mock]));
    if ($payments->create($event,$hold)!==$payment || count($mock)!==0
        || $mock->getLastRequest()->getHeaderLine('Idempotency-Key')!==$hold
        || $service->reserve($event,$event,'order',$rows)!==$hold
        || $payments->create($event,$hold)!==$payment) exit(2);
    if ($read("SELECT participant FROM seat_allocations WHERE event_id=? AND allocation_key=?
        AND expires_at>statement_timestamp() ORDER BY participant",$event,$hold)!==$emails
        || $read('SELECT id FROM registration_groups WHERE event_id=?',$event)) exit(3);
} else {
    $q=$db->prepare("SELECT h.hold_id,p.request_body,p.gateway_payment_id FROM paid_hold_requests h
        JOIN paid_payment_attempts p USING(hold_id) WHERE h.event_id=? AND h.booker_id=?");
    $q->execute([$event,$event]);
    $attempts=$q->fetchAll(PDO::FETCH_ASSOC);
    if (count($attempts)!==1 || $attempts[0]['gateway_payment_id']!==$payment) exit(4);
    $hold=$attempts[0]['hold_id'];
    $body=json_decode($attempts[0]['request_body'],true,flags:JSON_THROW_ON_ERROR);
    if ($body['amount']['value']!==$amount['value'] || $body['amount']['currency']!=='RUB'
        || $body['metadata']['order_id']!==$hold) exit(5);
    $result=['id'=>$payment,'metadata'=>['order_id'=>$hold],'amount'=>$amount,'status'=>'succeeded',
        'paid'=>true,'captured_at'=>(new DateTimeImmutable())->format('Y-m-d\TH:i:s.uP')];
    $worker=new App\Registration\PaymentNotifications($db);
    foreach (['confirmed','already_processed'] as $expected) {
        $db->beginTransaction();
        if ($worker->applyStatus('payment.succeeded',$result)!==$expected) exit(6);
        $db->commit();
        if ($read('SELECT paid_hold_id FROM registration_groups WHERE event_id=?',$event)!==[$hold]
            || $read('SELECT email FROM registrations WHERE group_id=? AND cancelled_at IS NULL
                ORDER BY email',$hold)!==$emails
            || $read("SELECT participant FROM seat_allocations WHERE event_id=? AND allocation_key=?
                AND expires_at IS NULL AND mode='hall' ORDER BY participant",$event,$hold)!==$emails
            || $read('SELECT gateway_payment_id FROM paid_payment_attempts WHERE hold_id=?
                AND captured_at IS NOT NULL AND nonpayment_confirmed_at IS NULL',$hold)!==[$payment]) exit(7);
        $ids=$read('SELECT id FROM registrations WHERE group_id=? ORDER BY id',$hold);
        if (count($ids)!==2 || (isset($original) && $ids!==$original)) exit(8);
        $original=$ids;
    }
}
echo 'ok';
"""


def check_update(project, db_container, old_api_image, new_api_image):
    """Вернуть путь к успешно восстановленному архиву; не применять live-миграции."""
    if _held.get(project, (None,))[0] != os.getpid():
        raise RuntimeError("Сначала захватите блокировку выпуска.")
    if not re.fullmatch(r"[a-f0-9]{12,64}", db_container) or not all(
            re.fullmatch(_ID, image) for image in (old_api_image, new_api_image)):
        raise RuntimeError("Нужны ID контейнера и неизменяемые ID обоих образов.")
    endpoint = os.environ.get("DOCKER_HOST") or _docker(
        "локальный Docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}").decode().strip()
    if not endpoint.startswith("unix://") or os.getenv("DOCKER_CONTEXT") and os.getenv("DOCKER_HOST"):
        raise RuntimeError("Нужен локальный Docker для проверки ресурсов хоста.")
    info, = json.loads(_docker("источник архива", "container", "inspect", db_container))
    labels = info["Config"]["Labels"]
    if (labels.get("com.docker.compose.project") != project
            or labels.get("com.docker.compose.service") != "db" or not info["State"]["Running"]):
        raise RuntimeError("Источник архива не является действующей БД проекта.")
    live = info["Id"]
    root = _held[project][1]
    query = ["psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "eventhub", "-c"]
    size = int(_docker("размер БД", "exec", live, *query, "SELECT pg_database_size(current_database())"))
    disk = _docker("место Docker", "exec", live, "df", "-Pk", "/", "/var/lib/postgresql/data")
    free = min(int(line.split()[-3])*1024 for line in disk.splitlines()[1:])
    ram = re.search(r"^MemAvailable:\s+(\d+) kB$", Path("/proc/meminfo").read_text(), re.M)
    _capacity(size, shutil.disk_usage(root).free, free, int(ram[1])*1024 if ram else 0)
    with tempfile.NamedTemporaryFile(dir=root, suffix=".partial", delete=False) as out:
        path = Path(out.name)
    try:
        with path.open("wb") as out:
            _docker("pg_dump рабочей БД", "exec", live, "pg_dump", "--lock-wait-timeout=1s",
                    "-Fc", "-U", "postgres", "-d", "eventhub", stdout=out, timeout=300)
            out.flush()
            os.fsync(out.fileno())
        # pg_restore получает файловый дескриптор, а не буфер Python.
        with path.open("rb", buffering=0) as dump:
            if dump.read(5) != b"PGDMP":
                raise RuntimeError("Получен не архив PostgreSQL.")
            dump.seek(0)
            tables = _rehearse(info["Image"], dump, old_api_image, new_api_image)
        if tables:
            # На рабочей БД только SELECT. Гонку после проверки обязан ограничить
            # lock_timeout самой live-миграции; preflight не резервирует блокировки.
            conditions = []
            for table, mode in tables.items():
                compatible = ", ".join(f"'{m}'" for m in _COMPATIBLE[mode])
                conflict = f" AND mode NOT IN ({compatible})" if compatible else ""
                conditions.append(f"(relation='public.{table}'::regclass{conflict})")
            sql = ("SELECT EXISTS (SELECT FROM pg_locks WHERE locktype='relation' "
                   "AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) "
                   "AND pid IS DISTINCT FROM pg_backend_pid() AND (" + " OR ".join(conditions) + "))")
            if _docker("блокировки рабочей таблицы", "exec", live, *query, sql).strip() != b"f":
                raise RuntimeError("Целевая таблица занята; выпуск не допущен.")
        final = path.with_suffix(".dump")
        path.rename(final)
        return final
    finally:
        path.unlink(missing_ok=True)


def _rehearse(pg_image, dump, old, new):
    if not re.fullmatch(_ID, pg_image):
        raise RuntimeError("Не подтверждён образ PostgreSQL.")
    name = "eh-preflight-" + secrets.token_hex(16)
    with ExitStack() as cleanup:
        # Новый контейнер с собственным анонимным PGDATA, без сети, портов и bind.
        db = _docker("создание отдельной PostgreSQL", "create", "--pull=never", "--network", "none",
                     "--name", name, "-e", "POSTGRES_HOST_AUTH_METHOD=trust", pg_image).decode().strip()
        cleanup.callback(_docker, "очистка восстановленной копии", "rm", "-fv", db)
        _docker("запуск отдельной PostgreSQL", "start", db)
        for _ in range(30):
            try:
                _docker("готовность копии", "exec", db, "pg_isready", "-h", "127.0.0.1",
                        "-U", "postgres", timeout=4)
                break
            except RuntimeError:
                time.sleep(1)
        else:
            raise RuntimeError("Отдельная PostgreSQL не готова.")
        _docker("создание роли копии", "exec", db, "createuser", "-U", "postgres", "eventhub")
        _docker("создание базы копии", "exec", db, "createdb", "-U", "postgres", "-O", "eventhub", "eventhub")
        _docker("восстановление pg_restore", "exec", "-i", db, "pg_restore", "--single-transaction",
                "--exit-on-error", "-U", "postgres", "-d", "eventhub", stdin=dump, timeout=300)
        raw = _docker("журнал восстановленной базы", "exec", db, "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
                      "-U", "eventhub", "-d", "eventhub", "-c",
                      "SELECT json_object_agg(name,digest) FROM applied_migrations")
        journal = json.loads(raw)
        def app(stage, image, args, extra=()):
            # Доступен только loopback временной PostgreSQL. Никаких живых секретов.
            return _docker(stage, "run", "--rm", "--pull=never", "--network", "container:"+db,
                           "-e", "DB_DSN=pgsql:host=127.0.0.1;dbname=eventhub", "-e", "DB_USER=eventhub",
                           "-e", "DB_PASSWORD=unused", "-e", "APP_ENV=prod", "-e", "CONTENT_SOURCE=bitrix",
                           "-e", "PGOPTIONS="+LIVE_PGOPTIONS, *extra, "--entrypoint", "timeout",
                           image, "15", "php", *args, timeout=25)
        old_files = json.loads(app("миграции действующей версии", old, ["-r", _FILES]))
        if not journal or any(journal.get(n) != v["digest"] for n,v in old_files.items()) or not old_files:
            raise RuntimeError("Действующая версия не совпадает с журналом миграций.")
        files = json.loads(app("миграции кандидата", new, ["-r", _FILES]))
        tables = _expansion(journal, files)
        reviewed = bool((files.keys() - old_files.keys()) & _REVIEWED.keys())
        # После отката приложения журнал может опережать старый образ.
        if (journal.keys() - old_files.keys()) & _REVIEWED.keys():
            _expansion({n: v["digest"] for n, v in old_files.items()}, {n: files[n] for n in journal})
        for table in tables:
            psql = ["psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "eventhub", "-d", "eventhub", "-c"]
            mode = {"ACCESS EXCLUSIVE": "ACCESS SHARE", "SHARE ROW EXCLUSIVE": "ROW EXCLUSIVE",
                    "ACCESS SHARE": "ACCESS EXCLUSIVE"}[tables[table]]
            _docker("удержание блокировки только на копии", "exec", "-d", "-e", "PGAPPNAME=eh-lock-probe",
                    db, *psql, f"BEGIN; LOCK public.{table} IN {mode} MODE; SELECT pg_sleep(40)")
            find = ("SELECT l.pid FROM pg_locks l JOIN pg_stat_activity a USING(pid) "
                    "WHERE a.application_name='eh-lock-probe' AND l.granted "
                    f"AND l.relation='public.{table}'::regclass")
            for _ in range(20):
                pid = _docker("наблюдение блокировки копии", "exec", db, *psql, find).strip()
                if pid.isdigit():
                    break
                time.sleep(.1)
            else:
                raise RuntimeError("На копии не подтверждена контрольная блокировка.")
            started = time.monotonic()
            # Только SQLSTATE lock_not_available подтверждает ожидаемый отказ.
            locked = app("проверка отказа при долгой блокировке", new, ["-r",
                         "try {require 'bin/prod-migrate.php';} catch (PDOException $e) {"
                         "if ($e->getCode()==='55P03') {echo '55P03';exit;} throw $e;}"])
            if locked != b"55P03" or time.monotonic() - started > 5:
                raise RuntimeError("Не подтверждён своевременный отказ по блокировке на копии.")
            _docker("освобождение блокировки копии", "exec", db, *psql,
                    f"SELECT pg_terminate_backend({pid.decode()})")
        app("миграция восстановленной базы", new, ["bin/prod-migrate.php"])
        after = _docker("проверка применённых миграций", "exec", db, "psql", "-XAt", "-U", "eventhub",
                        "-d", "eventhub", "-c", "SELECT json_object_agg(name,digest) FROM applied_migrations")
        if json.loads(after) != {name: v["digest"] for name, v in files.items()}:
            raise RuntimeError("После миграции журнал копии не совпадает с кандидатом.")
        for writer, reader in ((old, new), (new, old)):
            email = secrets.token_hex(16)+"@example.invalid"
            for image, op in ((writer, "create"), (reader, "confirm")):
                app("запись/чтение аккаунта: "+op, image, ["-r", _PROBE],
                    ("-e", "PROBE_EMAIL="+email, "-e", "PROBE_OP="+op))
            if reviewed:
                fixture = ("-e", "PROBE_EVENT=probe-"+secrets.token_hex(16),
                           "-e", "PROBE_PAYMENT="+str(uuid.uuid4()))
                for image, op in ((writer, "reserve"), (reader, "confirm")):
                    if app("платная группа: "+op, image, ["-r", _PAID_PROBE],
                           (*fixture, "-e", "PROBE_OP="+op)) != b"ok":
                        raise RuntimeError("Не подтверждена совместимость платной групповой брони: "+op)
        return tables
