#!/usr/bin/env python3
"""Приёмка на локальном Linux Docker Engine. Порядок запуска: managed-delivery.md."""
import argparse
import contextlib
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import ssl
import subprocess as sp
import tempfile
import time
from html.parser import HTMLParser
from urllib.request import HTTPSHandler, ProxyHandler, build_opener
from bitrix_fixture import write_export

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
EXPORT = "http://bitrix-export:8090/events"


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tag = ""
        self.words = []

    def handle_starttag(self, tag, attrs):
        self.tag = tag

    def handle_endtag(self, tag):
        self.tag = ""

    def handle_data(self, data):
        if self.tag not in ("script", "style"):
            self.words.append(data.strip())


def transport_env(work):
    env = {k: v for k, v in os.environ.items()
           if k.lower() in ("http_proxy", "https_proxy", "all_proxy", "ftp_proxy")}
    bypass = dict.fromkeys(host.strip() for key in ("no_proxy", "NO_PROXY")
                           for host in os.environ.get(key, "").split(",") if host.strip())
    bypass.update(dict.fromkeys(("localhost", "127.0.0.1", "127.0.0.2", "127.0.0.3", "127.0.0.4", "::1")))
    env["no_proxy"] = env["NO_PROXY"] = ",".join(bypass)
    env["SSL_CERT_FILE"] = str(work/"trust.pem")
    if "SSL_CERT_DIR" in os.environ:
        env["SSL_CERT_DIR"] = os.environ["SSL_CERT_DIR"]
    return env


def build_trust(work):
    # Сохраняем исходный PEM целиком (включая корпоративные CA), не меняя доверие хоста.
    paths = ssl.get_default_verify_paths()
    if paths.cafile:
        roots = Path(paths.cafile).read_bytes()
    else:
        roots = b"".join(ssl.DER_cert_to_PEM_cert(der).encode("ascii")
                         for der in ssl.create_default_context().get_ca_certs(binary_form=True))
    require(bool(roots.strip()), "Не найдены корни хоста: задайте SSL_CERT_FILE с доверенным PEM-набором")
    (work/"trust.pem").write_bytes(roots + b"\n" + (work/"ca.crt").read_bytes())


def scenario(args, mode, work):
    project = "eventhub-prod-accept-" + secrets.token_hex(10)
    print(f"{mode}: {project}", flush=True)
    cwd = ROOT
    if mode == "partial":
        cwd = work / "checkout"
        (cwd/"apps").mkdir(parents=True)
        for name in ("Makefile", "compose.prod.yaml", "compose.prod-bitrix.yaml"):
            shutil.copy(ROOT/name, cwd/name)
        (cwd/"infra").symlink_to(ROOT/"infra", target_is_directory=True)
        shutil.copytree(ROOT/"apps/bitrix", cwd/"apps/bitrix", ignore=shutil.ignore_patterns(".local", "node_modules"))
        seed = cwd/"apps/bitrix/local/modules/eventhub.content/seed.php"
        original = seed.read_text()
        anchor = "    $venue = $event['venue'];"
        require(original.count(anchor) == 1, "Изменился цикл наполнения: проверьте точку отказа")
        seed.write_text(original.replace(anchor, "    if ($event['id'] === 'city-archive') exit(79);\n"+anchor))
    network = project + "_default"
    lockdir = Path("/var/tmp/release-" + project)
    require(not lockdir.exists(), "Занят каталог блокировки")
    env = {k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_CONFIG", "XDG_RUNTIME_DIR") if k in os.environ}
    env.update(transport_env(work))
    env.update(EVENTHUB_ENV="prod", EVENTHUB_PROD_PROJECT=project, COMPOSE_PARALLEL_LIMIT="1", PYTHONDONTWRITEBYTECODE="1",
               COMPOSE_DISABLE_ENV_FILE="1", BITRIX_ARCHIVE=str(args.archive.resolve()),
               REGISTRATION_EMPLOYEE_DOMAINS="staff.invalid", BX_ADMIN_EMAIL="admin@staff.invalid",
               MAIL_FROM="test@staff.invalid", SMTP_URL="smtp://relay:1025", GATEWAY_SHOP_ID="accept",
               GATEWAY_URL="http://upstream", UNLEASH_FEATURES_URL="http://upstream/features.json")
    for k in ("POSTGRES_PASSWORD", "EVENTHUB_DB_PASSWORD", "GATEWAY_SECRET", "UNLEASH_CLIENT_TOKEN",
              "BITRIX_STATUS_TOKEN", "BX_ADMIN_PASSWORD", "BX_DB_PASSWORD", "BX_ROOT_PASSWORD"):
        env[k] = secrets.token_hex(24) + "Aa1!"
    if mode != "external":
        env["BITRIX_ACCEPT_LICENSE"] = "1"  # Явное согласие проверено в main.
    else:
        env["BITRIX_EXPORT_URL"] = "http://upstream/events.json"
        for key in list(env):
            if key.startswith("BX_"):
                del env[key]
    with contextlib.ExitStack() as ports:
        for k in ("PROD_WEB_PORT", "PROD_API_PORT", "BITRIX_PORT", "tls"):
            sock = ports.enter_context(socket.socket())
            sock.bind(("0.0.0.0", 0))
            env[k] = str(sock.getsockname()[1])
    port = env.pop("tls")
    web, api = [f"https://127.0.0.{i}:{port}" for i in (2, 3)]
    env.update(ACCOUNT_WEB_ORIGIN=web, ACCOUNT_API_ORIGIN=api, GATEWAY_PUBLIC_ORIGIN=f"https://127.0.0.4:{port}")
    http = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context(cafile=env["SSL_CERT_FILE"])))
    def run(*cmd, timeout=60, **kwargs):
        return sp.run(cmd, check=True, env=env, cwd=cwd, timeout=timeout, text=True,
                      stdout=sp.PIPE, **kwargs).stdout.strip()

    for kind in ("api", "web"):
        env["EVENTHUB_RELEASE_" + kind.upper() + "_IMAGE"] = run(
            "docker", "image", "inspect", "-f", "{{.Id}}", getattr(args, kind))
    owner = "label=com.docker.compose.project=" + project
    require(not any(run("docker", *cmd, "--filter", owner) for cmd in
                    (("ps", "-aq"), ("network", "ls", "-q"), ("volume", "ls", "-q"))), "Проект не пуст")
    require(not run("docker", "volume", "ls", "-q", "--filter", "name=^"+project+"_"), "Занято имя тома")
    require(not run("docker", "network", "ls", "-q", "--filter", "name=^"+network+"$"), "Занято имя сети")
    base = ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.prod.yaml"]
    def service(name):
        ids = run("docker", "ps", "-q", "--filter", owner, "--filter", "label=com.docker.compose.service="+name).split()
        require(len(ids) == 1, "Не найден единственный работающий сервис " + name)
        return ids[0]

    journal = lockdir / "bitrix-phase"
    log = work / (project + ".log")
    def production(success=True, during=None, expected=None, limit=2700):
        # Отдельная группа: при таймауте не оставляем make или его docker CLI в фоне.
        with log.open("w+") as out:
            p = sp.Popen(["make"], env=env, cwd=cwd, start_new_session=True, stdout=out, stderr=sp.STDOUT)
            deadline = time.monotonic() + limit
            try:
                if during:
                    during(p)
                result = p.wait(timeout=max(1, deadline-time.monotonic()))
            finally:
                if p.poll() is None:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait(timeout=10)
            out.seek(0)
            output = out.read()
        if (result == 0) != success or expected and expected not in output:
            tail = output[-1600:]
            for key, value in env.items():
                if any(word in key for word in ("SECRET", "TOKEN", "PASSWORD")):
                    tail = tail.replace(value, "***")
            raise RuntimeError(f"Неожиданный результат make ({result}): {tail}")

    def observe_lock(p):
        deadline = time.monotonic() + 60
        while p.poll() is None and time.monotonic() < deadline:
            if lockdir.is_dir():
                fd = os.open(lockdir, os.O_DIRECTORY)
                try:
                    try:
                        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
                    except BlockingIOError:
                        break
                finally:
                    os.close(fd)
            time.sleep(.1)
        else:
            raise RuntimeError("Не наблюдалась блокировка первого запуска")
        # Отдельный вывод: не перезаписываем открытый журнал первого процесса.
        result = sp.run(["make"], env=env, cwd=ROOT, capture_output=True, timeout=20, text=True)
        require(result.returncode != 0 and "Уже выполняется" in result.stderr, "Нет отказа второго процесса по блокировке")

    def probe_cms(title=None):
        opts = ["-e", "TEST_TITLE="+title] if title else []
        output = run("docker", "exec", "-i", "-e", "MANAGED_DELIVERY_TEST=1", *opts, service("cms"),
                     "php83", "-d", "short_open_tag=On", input=(HERE/"managed-delivery.php").read_text())
        return json.loads(output) if title is None else None

    def exported():
        inspect_env = dict(env, BITRIX_EXPORT_URL=env.get("BITRIX_EXPORT_URL", EXPORT))
        return json.loads(sp.check_output([*base, "exec", "-T", "sync", "php", "-r",
            'readfile(getenv("BITRIX_EXPORT_URL"));'], env=inspect_env, cwd=ROOT, timeout=25))

    def check_card(row):
        path = "/events/" + row["id"]
        with http.open(api + "/api/v1" + path, timeout=15) as response:
            found = json.load(response)
        require(all(found[k] == row[k] for k in ("id", "title", "venue", "speakers")), "Не совпала карточка API")
        with http.open(web + path, timeout=25) as response:
            text = Text()
            text.feed(response.read().decode())
        require(all(s in text.words for s in (row["title"], row["venue"], *row["speakers"])), "Не совпала страница")

    source = json.loads((ROOT/"infra/source/events.json").read_text())
    published = [r for r in source if r["published"]]
    edited = "Редакторская правка " + project[-8:]
    if mode == "external":
        published[0]["title"] = edited
    data = work / project
    data.mkdir(mode=0o755)
    if mode == "external":
        write_export(data/"events.json", source)
    shutil.copy(ROOT/"apps/api/tests/fixtures/staff-flags.json", data/"features.json")
    for file in data.iterdir():
        file.chmod(0o644)
    data.chmod(0o755)
    net = run("docker", "network", "create", "--subnet", args.subnet, "--label", owner.removeprefix("label="),
              "--label", "com.docker.compose.network=default", network)
    with contextlib.ExitStack() as clean:
        if mode == "rollback":
            def cleanup_journal():
                if lockdir.exists():
                    shutil.rmtree(lockdir)
            clean.callback(cleanup_journal)
        clean.callback(run, "docker", "network", "rm", net)
        def cleanup_prod():
            # Только объекты свежего проекта; нет down --remove-orphans, prune или очистки образов.
            for list_cmd, delete_cmd in [(("ps", "-aq"), ("rm", "-fv")), (("volume", "ls", "-q"), ("volume", "rm"))]:
                ids = run("docker", *list_cmd, "--filter", owner).split()
                if ids:
                    run("docker", *delete_cmd, *ids, timeout=120)
        clean.callback(cleanup_prod)
        def fixture(alias, *opts):
            cid = run("docker", "run", "-d", "--network", network, "--network-alias", alias, *opts, timeout=300)
            clean.callback(run, "docker", "rm", "-fv", cid)
        fixture("upstream", "-p", f"127.0.0.2:{port}:443", "-p", f"127.0.0.3:{port}:443",
                "-p", f"127.0.0.4:{port}:444", "-v", f"{HERE}/managed-delivery.conf:/etc/nginx/conf.d/default.conf:ro",
                "-v", f"{work}/server.crt:/test/server.crt:ro", "-v", f"{work}/server.key:/test/server.key:ro",
                "-v", f"{data}:/data:ro", "nginx:alpine")
        fixture("relay", "axllent/mailpit:v1.32.0")
        for attempt in range(10):
            try:
                with http.open(env["GATEWAY_PUBLIC_ORIGIN"] + "/health", timeout=3) as response:
                    require(json.load(response) == {"status": "ok"}, "Не подтверждено доверие к тестовому шлюзу")
                break
            except OSError:
                if attempt == 9:
                    raise
                time.sleep(.5)
        if mode == "managed":
            production(during=observe_lock)
            require(journal.read_text().strip() == "delivered", "Первый запуск не подтвердил доставку")
            rows = exported()
            require(sorted(r["id"] for r in rows) == sorted(r["id"] for r in source), "Не совпал состав экспорта")
            for row in published:
                saved = next(r for r in rows if r["id"] == row["id"])
                require(all(saved[k] == row[k] for k in row), "Не совпали данные CMS")
                check_card(row)
            with http.open(f"http://127.0.0.1:{env['BITRIX_PORT']}/bitrix/admin/index.php?lang=ru", timeout=15) as res:
                require(b"USER_LOGIN" in res.read(), "Админка не показала форму входа")
            before = probe_cms()
            require(before["admin"][1] == env["BX_ADMIN_EMAIL"], "Не совпал адрес администратора")
            probe_cms(edited)
            del before["ids"]["venues"]["workshop"]
            require(before == probe_cms(), "Редакторская операция изменила посторонние записи")
            production()
            require(before == probe_cms(), "Повтор изменил идентификаторы, реквизиты, роли или восстановил площадку")
            old_port = env["BITRIX_PORT"]
            old_admin = service("bitrix-admin")
            with socket.socket() as busy:
                busy.bind(("127.0.0.1", 0))
                busy.listen()
                env["BITRIX_PORT"] = str(busy.getsockname()[1])
                production(False, expected=f"Порт {env['BITRIX_PORT']} недоступен")
                require(service("bitrix-admin") == old_admin, "Отказ смены порта заменил админку")
                with http.open(f"http://127.0.0.1:{old_port}/bitrix/admin/index.php?lang=ru", timeout=15) as res:
                    require(b"USER_LOGIN" in res.read(), "После отказа утрачен прежний вход")
            production()
            with http.open(f"http://127.0.0.1:{env['BITRIX_PORT']}/bitrix/admin/index.php?lang=ru", timeout=15) as res:
                require(b"USER_LOGIN" in res.read(), "Через новый порт не открывается форма входа")
            row = {**next(r for r in published if r["id"] == "print-studio"), "title": edited}
            actual = next(r for r in exported() if r["id"] == row["id"])
            require(all(actual[k] == row[k] for k in row), "Повтор затёр правку или связи")
            deadline = time.monotonic() + 65
            while True:
                try:
                    check_card(row)
                    break
                except RuntimeError:
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(1)
        elif mode == "rollback":
            candidate = run("docker", "image", "inspect", "-f", "{{.Id}}", args.candidate_web)
            require(candidate != env["EVENTHUB_RELEASE_WEB_IMAGE"], "Нужны разные образы сайта")
            production()
            env["EVENTHUB_RELEASE_WEB_IMAGE"] = candidate
            production()
            def slot():
                return run("docker", "exec", service("entry"), "wget", "-qO-", "http://127.0.0.1:8099/slot")
            require(slot() == "green", "Кандидат не принял маршрут")
            exporter = service("bitrix-export")
            run("docker", "stop", exporter)
            del env["EVENTHUB_RELEASE_WEB_IMAGE"], env["EVENTHUB_RELEASE_API_IMAGE"]
            env["EVENTHUB_RELEASE_ACTION"] = "rollback"
            production()
            require(slot() == "blue" and run("docker", "inspect", "-f", "{{.State.Running}}", exporter) == "false",
                    "Откат не вернул маршрут при остановленном экспорте")
            check_card(published[0])

            # Подменяем только том MySQL этого одноразового проекта после успешного отката.
            volume = project + "_bitrix-db"
            run("docker", "rm", "-f", service("bitrix-db"))
            run("docker", "volume", "rm", volume)
            run("docker", "volume", "create", "--label", "com.docker.compose.project="+project+"-foreign",
                "--label", "com.docker.compose.volume=bitrix-db", volume)
            clean.callback(run, "docker", "volume", "rm", volume)
            production(False, expected="Не подтверждён владелец тома CMS")
            require(slot() == "blue", "При неверном владельце изменился маршрут")
        elif mode == "partial":
            production(False, expected="первичное наполнение")
            partial = probe_cms()
            require(journal.read_text().strip() == "seed" and set(partial["ids"]["events"]) == {"print-studio"},
                    "Не подтверждено прерывание после первой карточки")
            seed.write_text(original)
            production()
            after = probe_cms()
            require(journal.read_text().strip() == "delivered" and partial["admin"] == after["admin"]
                    and all(after["ids"][block].get(key) == value for block, items in partial["ids"].items()
                            for key, value in items.items()), "Повтор не сохранил результат частичного наполнения")
            for row in published:
                check_card(row)
        elif mode == "external":
            production()
            check_card(published[0])
            (data/"events.json").rename(data/"disabled")
            production(False)
            require(not journal.exists() and not run("docker", "volume", "ls", "-q", "--filter", owner,
                    "--filter", "name=bitrix"), "Внешний источник заменён локальной CMS")
            (data/"disabled").rename(data/"events.json")
            production()
            check_card(published[0])
        else:
            def interrupt_export(p):
                deadline = time.monotonic() + 2100
                while p.poll() is None and time.monotonic() < deadline:
                    if journal.exists() and journal.read_text().strip() == "seeded":
                        cid = service("bitrix-export")
                        run("docker", "pause", cid)
                        clean.callback(run, "docker", "unpause", cid)
                        return
                    time.sleep(.1)
                raise RuntimeError("Не достигнут этап между наполнением CMS и импортом")
            production(False, during=interrupt_export)
            require(journal.read_text().strip() == "seeded", "Отказ импорта ошибочно отмечен как доставка")
            with http.open(api + "/api/v1/events", timeout=15) as response:
                require(json.load(response) == [], "До импорта в API появились мероприятия")
        print(f"{mode}: проверки пройдены", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--subnet", required=True, help="Свободная IPv4-подсеть Docker, например 10.214.87.0/24")
    parser.add_argument("--scenario", choices=["managed", "external", "import", "partial", "rollback", "all"], default="managed")
    parser.add_argument("--archive", type=Path, default=ROOT/"apps/bitrix/.local/business_encode.tar.gz")
    parser.add_argument("--api", default="eventhub-acceptance-api:local")
    parser.add_argument("--web", default="eventhub-acceptance-web:local")
    parser.add_argument("--candidate-web", help="Другой локальный образ сайта для проверки отката")
    args = parser.parse_args()
    if args.scenario in ("rollback", "all") and not args.candidate_web:
        parser.error("Для проверки отката укажите --candidate-web")
    subnet = ipaddress.ip_network(args.subnet)
    if subnet.version != 4 or subnet.prefixlen > 26:
        parser.error("Нужна свободная IPv4-подсеть не меньше /26")
    if args.scenario != "external" and (os.getenv("BITRIX_ACCEPT_LICENSE") != "1" or not args.archive.is_file()):
        parser.error("Нужны явное BITRIX_ACCEPT_LICENSE=1 и доступный --archive")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="managed-delivery-") as directory:
        work = Path(directory)
        def openssl(*cmd):
            sp.run(["openssl", *cmd], cwd=work, check=True, timeout=30, stderr=sp.DEVNULL)
        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=Acceptance CA",
                "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign",
                "-addext", "subjectKeyIdentifier=hash", "-keyout", "ca.key", "-out", "ca.crt")
        openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=managed-delivery", "-out", "req", "-keyout", "server.key")
        (work/"san").write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
                                "subjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid:always\n"
                                "subjectAltName=IP:127.0.0.2,IP:127.0.0.3,IP:127.0.0.4\nextendedKeyUsage=serverAuth\n")
        openssl("x509", "-req", "-in", "req", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial",
                "-days", "1", "-extfile", "san", "-out", "server.crt")
        build_trust(work)
        for i in (2, 3, 4):
            openssl("verify", "-x509_strict", "-purpose", "sslserver", "-verify_ip", f"127.0.0.{i}",
                    "-CAfile", "trust.pem", "server.crt")
        for mode in (["managed", "external", "import", "partial", "rollback"] if args.scenario == "all" else [args.scenario]):
            scenario(args, mode, work)


if __name__ == "__main__":
    main()
