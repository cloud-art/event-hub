"""Приёмка выпуска с двойником CMS. Без --docker только готовит и проверяет файлы."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
from urllib.request import ProxyHandler, build_opener

from bitrix_fixture import write_export

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
COUNTER = "/www/local/modules/eventhub.content/install-export-counter.php"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def prepare(work):
    (work / "infra").symlink_to(ROOT / "infra")
    (work / "compose.prod.yaml").symlink_to(ROOT / "compose.prod.yaml")
    shutil.copy(ROOT / "compose.prod-bitrix.yaml", work / "bitrix-base.yaml")
    shutil.copy(HERE / "release-fixture.yaml", work / "compose.prod-bitrix.yaml")
    shutil.copy(HERE / "release-fixture.conf", work / "fixture.conf")
    shutil.copy(ROOT / "apps/api/tests/fixtures/staff-flags.json", work / "flags.json")
    cards = json.loads((ROOT / "infra/source/events.json").read_text())
    write_export(work / "events.json", cards)
    (work / "module.sql").write_text(
        "USE bx;\nCREATE TABLE b_module (ID varchar(64) PRIMARY KEY);\n"
        "INSERT INTO b_module VALUES ('eventhub.content');\n")
    # Двойник принимает только обслуживание счётчика; установщика и seed на стенде нет.
    php = work / "php83"
    php.write_text('#!/bin/sh\nset -eu\nwhile [ "${1-}" = -d ]; do shift 2; done\n'
                   f'[ "$#" = 1 ] && [ "$1" = "{COUNTER}" ] || exit 64\n'
                   'echo counter >> "${FIXTURE_COUNTER_LOG:?}"\n')
    php.chmod(0o755)
    for file in ("module.sql", "flags.json", "events.json", "fixture.conf"):
        (work / file).chmod(0o644)
    log = work / "counter-calls"
    for path, expected in ((COUNTER, 0), ("/opt/wizard.php", 64)):
        rc = subprocess.run([php, "-d", "short_open_tag=On", path],
                            env={"FIXTURE_COUNTER_LOG": str(log)}, timeout=3).returncode
        require(rc == expected, "Неверная граница двойника обслуживания CMS")
    require(log.read_text().splitlines() == ["counter"], "Нет квитанции обслуживания")
    return next(row for row in cards if row["published"])


def acceptance(args, work, card):
    project = "eventhub-prod-fixture-" + secrets.token_hex(10)
    env = {k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_CONFIG", "DOCKER_HOST",
                                       "DOCKER_CONTEXT", "XDG_RUNTIME_DIR") if k in os.environ}
    env.update(EVENTHUB_PROD_PROJECT=project, COMPOSE_DISABLE_ENV_FILE="1", COMPOSE_PARALLEL_LIMIT="1",
               ACCOUNT_WEB_ORIGIN="https://web.eventhub.test", ACCOUNT_API_ORIGIN="https://api.eventhub.test",
               GATEWAY_PUBLIC_ORIGIN="https://pay.eventhub.test", GATEWAY_URL="http://gateway:8080",
               SMTP_URL="smtp://relay:1025", GATEWAY_SHOP_ID="fixture", MAIL_FROM="test@example.invalid",
               REGISTRATION_EMPLOYEE_DOMAINS="staff.invalid", BX_ADMIN_EMAIL="admin@example.invalid",
               UNLEASH_FEATURES_URL="http://cms:8080/features.json")
    for name in ("GATEWAY_SECRET", "UNLEASH_CLIENT_TOKEN", "BITRIX_STATUS_TOKEN", "POSTGRES_PASSWORD",
                 "EVENTHUB_DB_PASSWORD", "BX_DB_PASSWORD", "BX_ROOT_PASSWORD", "BX_ADMIN_PASSWORD"):
        env[name] = secrets.token_hex(20)

    def run(*cmd, timeout=30):
        return subprocess.check_output(cmd, cwd=work, env=env, text=True, timeout=timeout).strip()

    endpoint = env.get("DOCKER_HOST") or run("docker", "context", "inspect", "-f", "{{.Endpoints.docker.Host}}")
    require(endpoint.startswith("unix://") and not (env.get("DOCKER_CONTEXT") and env.get("DOCKER_HOST")),
            "Нужен локальный Docker")
    api, blue, green = [run("docker", "image", "inspect", "-f", "{{.Id}}", "--", ref)
                        for ref in (args.api, args.web, args.candidate_web)]
    require(blue != green, "Нужны два разных образа сайта")
    for ref in ("postgres:17-alpine", "mysql:8.0", "nginx:alpine"):
        run("docker", "image", "inspect", "-f", "{{.Id}}", ref)
    env.update(EVENTHUB_RELEASE_API_IMAGE=api, EVENTHUB_RELEASE_WEB_IMAGE=blue)
    with ExitStack() as ports:
        for key in ("PROD_WEB_PORT", "PROD_API_PORT", "BITRIX_PORT"):
            sock = ports.enter_context(socket.socket())
            sock.bind(("127.0.0.1", 0))
            env[key] = str(sock.getsockname()[1])
    cms = ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.prod-bitrix.yaml",
           "--profile", "bitrix"]
    owner = "label=com.docker.compose.project=" + project
    http = build_opener(ProxyHandler({}))

    def request(port, path):
        with http.open(f"http://127.0.0.1:{port}{path}", timeout=12) as res:
            return res.read().decode()

    def release(error=None):
        result = subprocess.run([sys.executable, "-B", str(ROOT / "infra/prod/start.py")], env=env,
                                cwd=work, text=True, stderr=subprocess.PIPE, timeout=900)
        if error is None:
            require(result.returncode == 0, result.stderr[-1600:])
        else:
            require(result.returncode != 0 and error in result.stderr, f"Ожидался отказ: {error}")

    def container(service):
        ids = run("docker", "ps", "-q", "--filter", owner, "--filter", "label=com.docker.compose.service="+service).split()
        require(len(ids) == 1, "Не найден единственный контейнер " + service)
        return ids[0]

    def route(slot):
        actual = run("docker", "exec", container("entry"), "wget", "-qO-", "http://127.0.0.1:8099/slot")
        require(actual == slot, "Неверный активный маршрут: " + actual)
        path = "/events/" + card["id"]
        require(json.loads(request(env["PROD_API_PORT"], "/api/v1"+path))["title"] == card["title"]
                and card["title"] in request(env["PROD_WEB_PORT"], path), "Карточка недоступна с хоста")

    lock = Path("/var/tmp/release-" + project)
    volume = project + "_bitrix-db"
    foreign = "eventhub.fixture.owner=" + project
    for kind in ("network", "volume"):
        require(not run("docker", kind, "ls", "-q", "--filter", "name="+project), "Коллизия имени проекта")
    require(not run("docker", "ps", "-aq", "--filter", owner), "Проект уже существует")
    lock.mkdir(mode=0o700)
    print("Одноразовый проект:", project, flush=True)
    with ExitStack() as clean:
        clean.callback(shutil.rmtree, lock)
        def cleanup():
            for ls, rm, label in ((("ps", "-aq"), ("rm", "-fv"), owner),
                                  (("volume", "ls", "-q"), ("volume", "rm"), owner),
                                  (("volume", "ls", "-q"), ("volume", "rm"), "label="+foreign),
                                  (("network", "ls", "-q"), ("network", "rm"), owner)):
                ids = run("docker", *ls, "--filter", label).split()
                if ids:
                    run("docker", *rm, *ids, timeout=90)
        clean.callback(cleanup)
        run(*cms, "up", "--pull", "never", "--no-build", "-d", "--wait", "bitrix-db", "cms", timeout=180)
        (lock / "bitrix-phase").write_text("delivered")
        release()
        route("blue")
        old = env["BITRIX_PORT"]
        path = "/bitrix/admin/index.php?lang=ru"
        require("fixture: USER_LOGIN" in request(old, path), "Нет исходного входа")
        admin = container("bitrix-admin")
        with socket.socket() as busy:
            busy.bind(("127.0.0.1", 0))
            busy.listen()
            env["BITRIX_PORT"] = str(busy.getsockname()[1])
            release("Порт " + env["BITRIX_PORT"] + " недоступен")
            require(container("bitrix-admin") == admin and "fixture: USER_LOGIN" in request(old, path),
                    "Отказ на занятом порту нарушил прежний вход")
        release()
        require("fixture: USER_LOGIN" in request(env["BITRIX_PORT"], path), "Нет входа на новом порту")
        env["EVENTHUB_RELEASE_WEB_IMAGE"] = green
        release()
        route("green")
        def counter_calls():
            return run(*cms, "exec", "-T", "cms", "cat", "/tmp/counter-calls").splitlines()
        calls = counter_calls()
        require(calls == ["counter"] * 3, "Не совпали вызовы обслуживания при штатных выпусках")
        run(*cms, "stop", "bitrix-export")
        sync = container("sync")
        probe = 'exit(@file_get_contents(getenv("BITRIX_EXPORT_URL")) === false ? 0 : 1);'
        run("docker", "exec", sync, "php", "-r", probe)
        del env["EVENTHUB_RELEASE_WEB_IMAGE"], env["EVENTHUB_RELEASE_API_IMAGE"]
        env["EVENTHUB_RELEASE_ACTION"] = "rollback"
        release()
        route("blue")
        run("docker", "exec", container("sync"), "php", "-r", probe)
        run("docker", "rm", "-f", container("bitrix-db"))
        run("docker", "volume", "rm", volume)
        run("docker", "volume", "create", "--label", foreign, "--label", "com.docker.compose.project="+project+"-other",
            "--label", "com.docker.compose.volume=bitrix-db", volume)
        release("Не подтверждён владелец тома CMS")
        route("blue")
        require(counter_calls() == calls, "Откат вызвал обслуживание CMS")
    print("Откат, защита владельца и смена порта проверены.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--docker", action="store_true", help="Запустить одноразовый стенд на локальном Docker")
    for option in ("api", "web", "candidate-web"):
        parser.add_argument("--"+option, help="Существующий локальный образ")
    args = parser.parse_args()
    if args.docker and not all((args.api, args.web, args.candidate_web)):
        parser.error("Нужны --api, --web и --candidate-web")
    with tempfile.TemporaryDirectory(prefix="eventhub-release-fixture-") as directory:
        work = Path(directory)
        card = prepare(work)
        if args.docker:
            acceptance(args, work, card)
        else:
            print("Файлы стенда подготовлены, двойник обслуживания проверен. Docker не вызывался.")
