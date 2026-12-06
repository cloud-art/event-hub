"""Допуск обновления. Рабочая БД используется только для чтения."""
import fcntl
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import time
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


def _capacity(size, free_backup, free_docker, available_ram):
    # Это нижние пороги допуска, а не измеренный бюджет конкретного сайта.
    # Предполагаем худший случай: архив и том на одном файловом разделе.
    if min(free_backup, free_docker) < 3 * size + 2 * _GIB:
        raise RuntimeError("Недостаточно места для архива, восстановления и второй версии.")
    if available_ram < 2 * _GIB:
        raise RuntimeError("Для второго комплекта недостаточно доступной памяти.")


def _expansion(applied, files):
    """По умолчанию отказ. Допускается только одно короткое расширение без переписи."""
    for name, digest in applied.items():
        if name not in files or files[name]["digest"] != digest:
            raise RuntimeError("Изменена или удалена ранее применённая миграция.")
    pending = sorted(files.keys() - applied.keys())
    if not applied or len(pending) > 1 or (pending and pending[0] <= max(applied)):
        raise RuntimeError("Неподдерживаемая последовательность миграций.")
    if not pending:
        return None
    sql = files[pending[0]]["sql"]
    # Не разбирать произвольный SQL: узкая грамматика без комментариев, литералов,
    # DEFAULT, ограничений, выражений и дополнительных команд.
    match = re.fullmatch(r"\s*ALTER\s+TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+"
                         r"ADD\s+COLUMN\s+[a-z_][a-z0-9_]*\s+"
                         r"(?:text|integer|bigint|boolean|date|timestamptz|uuid)\s*;\s*",
                         sql, re.ASCII | re.IGNORECASE)
    if not match:
        raise RuntimeError("Не доказано безопасное расширение схемы.")
    return match[1].lower()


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
            table = _rehearse(info["Image"], dump, old_api_image, new_api_image)
        if table:
            # На рабочей БД только SELECT. Гонку после проверки обязан ограничить
            # lock_timeout самой live-миграции; preflight не резервирует блокировки.
            sql = ("SELECT EXISTS (SELECT FROM pg_locks WHERE database=(SELECT oid FROM pg_database "
                   "WHERE datname=current_database()) AND relation='public."+table+"'::regclass "
                   "AND pid IS DISTINCT FROM pg_backend_pid())")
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
        table = _expansion(journal, files)
        if table:
            psql = ["psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "eventhub", "-d", "eventhub", "-c"]
            _docker("удержание блокировки только на копии", "exec", "-d", "-e", "PGAPPNAME=eh-lock-probe",
                    db, *psql, f"BEGIN; LOCK public.{table} IN ACCESS SHARE MODE; SELECT pg_sleep(40)")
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
        return table
