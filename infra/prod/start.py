import os
import re
import stat
import subprocess
import sys
import uuid
from urllib.parse import urlsplit

import release_preflight
import managed_bitrix
from release_control import DEFAULT_RETAIN_SECONDS, Release, existing_state, names, pin


def fail(name):
    sys.exit(f"Проверьте настройку {name}. Контейнеры не изменены.")


def required(name):
    value = os.getenv(name)
    if not value or value != value.strip() or any(ord(c) < 32 for c in value):
        fail(name)
    return value


def endpoint(name, schemes, origin=False):
    try:
        value = required(name)
        url = urlsplit(value)
        port = url.port
        if (url.scheme not in schemes or not url.hostname or port == 0
                or url.username is not None or url.password is not None or url.fragment
                or not re.fullmatch(r"[a-zA-Z0-9.-]+(?::[1-9][0-9]*)?", url.netloc)):
            fail(name)
        if origin and (value != f"https://{url.netloc}" or url.hostname in ("localhost", "127.0.0.1")):
            fail(name)
        return value
    except ValueError:
        fail(name)


web = endpoint("ACCOUNT_WEB_ORIGIN", {"https"}, True)
api = endpoint("ACCOUNT_API_ORIGIN", {"https"}, True)
if web == api:
    fail("ACCOUNT_API_ORIGIN (нужен отдельный адрес API)")
external = "BITRIX_EXPORT_URL" in os.environ
if external:
    endpoint("BITRIX_EXPORT_URL", {"http", "https"})
else:
    os.environ["BITRIX_EXPORT_URL"] = managed_bitrix.EXPORT
required("BITRIX_STATUS_TOKEN")
endpoint("UNLEASH_FEATURES_URL", {"https", "http"})
required("UNLEASH_CLIENT_TOKEN")
required("REGISTRATION_EMPLOYEE_DOMAINS")
gateway = endpoint("GATEWAY_URL", {"http", "https"})
if gateway.rstrip("/") != f"{urlsplit(gateway).scheme}://{urlsplit(gateway).netloc}":
    fail("GATEWAY_URL")
endpoint("GATEWAY_PUBLIC_ORIGIN", {"https"}, True)
required("GATEWAY_SHOP_ID")
required("GATEWAY_SECRET")
endpoint("SMTP_URL", {"smtp", "smtps"})
if not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]+", required("MAIL_FROM"), re.ASCII):
    fail("MAIL_FROM")
for key in ("POSTGRES_PASSWORD", "EVENTHUB_DB_PASSWORD"):
    if len(required(key)) < 16:
        fail(key)
if os.environ["POSTGRES_PASSWORD"] == os.environ["EVENTHUB_DB_PASSWORD"]:
    fail("EVENTHUB_DB_PASSWORD (отдельный пароль приложения)")
ports = [os.getenv(key, default) for key, default in
         (("PROD_WEB_PORT", "3280"), ("PROD_API_PORT", "8280"))]
if any(not re.fullmatch(r"[1-9][0-9]{0,4}", p) or int(p) > 65535 for p in ports) or ports[0] == ports[1]:
    fail("PROD_WEB_PORT / PROD_API_PORT")
if not external:
    ports.append(managed_bitrix.configuration(required, fail, ports))

project = os.getenv("EVENTHUB_PROD_PROJECT", "eventhub-prod")
if not re.fullmatch(r"eventhub-prod(?:-[a-z0-9-]+)?", project):
    fail("EVENTHUB_PROD_PROJECT")
compose = ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.prod.yaml"]


def read(*args):
    return subprocess.check_output(args, text=True, timeout=20).strip()


def image_id(value):
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        sys.exit("Нужен полный локальный ID образа sha256, не тег.")
    if read("docker", "image", "inspect", "-f", "{{.Id}}", value) != value:
        sys.exit("ID локального образа не подтверждён.")
    return value


def build_pair():
    release = uuid.uuid4().hex
    pair = []
    for service, directory, options in [
        ("api", "apps/api", ["--build-arg", "PHP_RUNTIME=fpm"]),
        ("web", "apps/web", ["--target", "production"]),
    ]:
        tag = f"{project}-{service}:{release}"
        subprocess.run(["docker", "build", "-t", tag, *options, directory], check=True, timeout=1200)
        pair.append(image_id(read("docker", "image", "inspect", "-f", "{{.Id}}", tag)))
    return tuple(pair)


def check_entry():
    for url in ("http://127.0.0.1:3000/login", "http://127.0.0.1:8080/api/v1/events"):
        subprocess.run([*compose, "exec", "-T", "entry", "wget", "-T", "5", "-qO", "/dev/null", url],
                       check=True, timeout=15)


def start(directory):
    # Не наследуем профили кандидата или автоматическое удаление соседних сервисов.
    for key in ("COMPOSE_PROFILES", "COMPOSE_REMOVE_ORPHANS", "COMPOSE_ENV_FILES",
                "EVENTHUB_BLUE_API", "EVENTHUB_BLUE_WEB", "EVENTHUB_GREEN_API", "EVENTHUB_GREEN_WEB",
                "EVENTHUB_MIGRATION_API", "EVENTHUB_WORKER_API", "EVENTHUB_BOOTSTRAP_API",
                "EVENTHUB_BOOTSTRAP_WEB", "EVENTHUB_VOLUME_SOURCE"):
        os.environ.pop(key, None)
    subprocess.run([*compose, "config", "--quiet"], check=True, timeout=20)
    requested = tuple(os.getenv("EVENTHUB_RELEASE_" + kind + "_IMAGE", "") for kind in ("API", "WEB"))
    if any(requested):
        requested = tuple(image_id(value) for value in requested)
    else:
        requested = None
    action = os.getenv("EVENTHUB_RELEASE_ACTION", "update")
    if action not in ("update", "resume", "rollback", "cleanup") or requested and action != "update":
        fail("EVENTHUB_RELEASE_ACTION (не смешивайте откат или resume с новой парой)")
    if not re.fullmatch(r"[1-9]\d{0,8}", os.getenv("EVENTHUB_RELEASE_RETAIN_SECONDS", str(DEFAULT_RETAIN_SECONDS))):
        fail("EVENTHUB_RELEASE_RETAIN_SECONDS")
    control = Release(project, compose)

    owned = "label=com.docker.compose.project=" + project
    managed = set(read(*compose, "--profile", "candidate", "config", "--services").splitlines())
    services = {}
    for line in read("docker", "ps", "--no-trunc", "-a", "--filter", owned, "--format",
                     '{{.ID}} {{.Label "com.docker.compose.service"}}').splitlines():
        fields = line.split()
        if len(fields) == 2 and fields[1] in managed:
            if fields[1] in services:
                sys.exit("Несколько контейнеров одного сервиса: требуется диагностика.")
            services[fields[1]] = fields[0]

    volume = project + "_pgdata"
    volume_names = read("docker", "volume", "ls", "--format", "{{.Name}}", "--filter", "name=" + volume).splitlines()
    bootstrap = None
    if volume in volume_names:
        label = '{{index .Labels "%s"}}'
        keys = ("com.docker.compose.project", "com.docker.compose.volume", "eventhub.release.topology", "eventhub.release.volume-source",
                "eventhub.release.bootstrap-api", "eventhub.release.bootstrap-web")
        values = read("docker", "volume", "inspect", "-f", " ".join(label % key for key in keys), volume).split()
        if len(values) != 6 or values[:3] != [project, "pgdata", "slots-v1"] or values[3] not in ("empty", "import"):
            sys.exit("Том старой или неизвестной установки: нужен отдельный перенос портов. Ничего не остановлено.")
        os.environ["EVENTHUB_VOLUME_SOURCE"] = values[3]
        bootstrap = tuple(values[4:])
        os.environ.update(EVENTHUB_BOOTSTRAP_API=bootstrap[0], EVENTHUB_BOOTSTRAP_WEB=bootstrap[1])

    archive = os.getenv("EVENTHUB_INITIAL_DUMP")
    if archive and (bootstrap or services):
        sys.exit("Начальный перенос разрешён только в новый проект без тома и контейнеров приложения.")
    state = None
    if services:
        expected = set(read(*compose, "config", "--services").splitlines())
        shared = expected - set(names("blue")) - {"init"}
        if not bootstrap or not {"entry", "db"} <= services.keys():
            sys.exit("Неполная или прежняя топология: автоматическая замена запрещена.")
        running = set(read(*compose, "--profile", "candidate", "ps", "--status", "running", "--services").splitlines())
        state = existing_state(control.load(), shared, running)
    pending = (state or {}).get("pending") or {}
    rollback = pending.get("action", action) == "rollback"
    delivery_pending = False
    if not external:
        if not bootstrap and not services and action not in ("update", "resume"):
            sys.exit("Для отката и очистки нужен работающий вход.")
        if archive:
            sys.exit("Для начального переноса укажите действующий внешний источник.")
        cms = managed_bitrix.Installation(project, directory)
        if rollback:
            cms.check_resources(True, rollback=True)
        else:
            delivery_pending = cms.prepare(bool(bootstrap or services), ports)
    elif directory and (directory / "bitrix-phase").exists():
        sys.exit("Для этого проекта зарегистрирована управляемая CMS. Смена источника запрещена.")

    def confirm_content():
        if delivery_pending:
            from content_delivery import check_delivery
            check_delivery()
            cms.mark("delivered")
        elif external:
            subprocess.run([*compose, "exec", "-T", "sync", "php", "-r",
                            "exit(is_array(json_decode(@file_get_contents(getenv('BITRIX_EXPORT_URL')),true))?0:1);"],
                           check=True, timeout=20)

    if services:
        control.operate(state, requested, action, services["db"])
        check_entry()
        confirm_content()
        return

    if action not in ("update", "resume"):
        sys.exit("Для отката и очистки нужен работающий вход.")
    pair = bootstrap or requested or build_pair()
    os.environ.update(EVENTHUB_BLUE_API=pair[0], EVENTHUB_BLUE_WEB=pair[1])
    if bootstrap:
        # После down не позволяем entrypoint PostgreSQL заново инициализировать пустой каталог.
        check = "test -s /data/PG_VERSION"
        if os.environ["EVENTHUB_VOLUME_SOURCE"] == "import":
            check += " && test -f /data/.eventhub-initial-restore-complete"
        if subprocess.run(["docker", "run", "--pull=never", "--rm", "--read-only", "--network", "none",
                           "--mount", f"type=volume,source={volume},target=/data,readonly", "--entrypoint",
                           "sh", "postgres:17-alpine", "-ec", check], timeout=30).returncode:
            sys.exit("Не подтверждена прежняя БД или завершённый перенос. Сервисы не запущены.")
    if archive:
        # Восстанавливаем до миграций, запуска приложения и фоновых задач.
        with os.fdopen(os.open(archive, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb", buffering=0) as dump:
            info = os.fstat(dump.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_mode & 0o077 or dump.read(5) != b"PGDMP"):
                sys.exit("Нужен собственный закрытый архив pg_dump -Fc.")
            dump.seek(0)
            os.environ["EVENTHUB_VOLUME_SOURCE"] = "import"
            subprocess.run([*compose, "up", "--no-deps", "-d", "--wait", "db"], check=True, timeout=150)
            subprocess.run([*compose, "exec", "-T", "db", "pg_restore", "-U", "postgres", "-d", "eventhub",
                            "--single-transaction", "--exit-on-error"], stdin=dump, check=True, timeout=1800)
            subprocess.run([*compose, "exec", "-T", "--user", "postgres", "db", "sh", "-ec",
                            'touch "$PGDATA/.eventhub-initial-restore-complete" && sync'],
                           check=True, timeout=30)
    if bootstrap:
        # Текущий комплект после down берём из журнала этого самого тома, а не из
        # неизменяемой метки первого запуска. Не заменяем БД или постоянный вход.
        control.run("up", "--no-deps", "-d", "--wait", "db", timeout=150)
        state = control.load()
        if state:
            active = state["active"]
            active_pair = state["slots"][active]
            pending = state.get("pending")
            if requested and list(requested) != active_pair and not pending:
                sys.exit("Сначала восстановите прежний маршрут: make без новой пары.")
            slots = dict(state["slots"])
            if pending:
                sys.exit("Прервана операция до полного down. Автоматический холодный запуск запрещён.")
            for slot, ids in slots.items():
                pin(slot, ids)
                control.run("up", "--no-deps", "--no-build", "-d", "--wait", *names(slot), timeout=150)
            os.environ["EVENTHUB_WORKER_API"] = active_pair[0]
            builds = state.get("builds", {})
            control.write_route(active, builds.get(state.get("previous")), builds.get(active), offline=True)
            shared = set(read(*compose, "config", "--services").splitlines()) - set(names("blue")) - {"db", "init"}
            control.run("up", "--no-deps", "--no-build", "-d", "--wait", *sorted(shared), timeout=180)
            control.operate(state, requested, action, read(*compose, "ps", "-q", "db"))
            check_entry()
            confirm_content()
            return
        sys.exit("Нет состояния выпуска для существующей БД. Автоматический выбор bootstrap запрещён.")
    control.write_route("blue", offline=True)
    subprocess.run([*compose, "up", "--no-build", "-d", "--wait", "--wait-timeout", "150"],
                   check=True, timeout=360)
    check_entry()
    control.save({"active": "blue", "slots": {"blue": list(pair)}, "pending": None})
    confirm_content()
    print(f"EventHub: {web} (API: {api}); начальный комплект: API {pair[0]}, сайт {pair[1]}.")


try:
    with release_preflight.guard(project) as directory:
        start(directory)
except (RuntimeError, subprocess.SubprocessError) as error:
    sys.exit(f"Промышленная операция остановлена: {error}")
