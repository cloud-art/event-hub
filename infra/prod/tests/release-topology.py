"""Проверка 1.1: один случайный проект и свободные loopback-порты; без сборки при передаче пары ID."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import urllib.request
from bitrix_fixture import write_export


root = Path(__file__).resolve().parents[3]
project = "eventhub-prod-topology-" + secrets.token_hex(6)
env = {k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_CONFIG", "EVENTHUB_RELEASE_API_IMAGE",
                                   "EVENTHUB_RELEASE_WEB_IMAGE") if k in os.environ}
env.update(EVENTHUB_ENV="prod", EVENTHUB_PROD_PROJECT=project, COMPOSE_PARALLEL_LIMIT="1",
           BITRIX_EXPORT_URL="http://upstream/events.json", UNLEASH_FEATURES_URL="http://upstream/features.json",
           ACCOUNT_API_ORIGIN="https://api.eventhub.test", ACCOUNT_WEB_ORIGIN="https://web.eventhub.test",
           GATEWAY_PUBLIC_ORIGIN="https://pay.eventhub.test", GATEWAY_URL="http://gateway:8080",
           SMTP_URL="smtp://relay:1025", MAIL_FROM="test@example.invalid", REGISTRATION_EMPLOYEE_DOMAINS="staff.invalid")
for key in ("BITRIX_STATUS_TOKEN", "GATEWAY_SHOP_ID", "GATEWAY_SECRET", "UNLEASH_CLIENT_TOKEN",
            "POSTGRES_PASSWORD", "EVENTHUB_DB_PASSWORD"):
    env[key] = secrets.token_hex(20)
with socket.socket() as a, socket.socket() as b:
    for sock, key in [(a, "PROD_WEB_PORT"), (b, "PROD_API_PORT")]:
        sock.bind(("127.0.0.1", 0))
        env[key] = str(sock.getsockname()[1])


def run(*args, deadline=25):
    return subprocess.check_output(args, cwd=root, env=env, text=True, timeout=deadline).strip()


compose = ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.prod.yaml"]
fixture = [*compose[:-1], "infra/prod/tests/fixture.yaml"]
owner = "label=com.docker.compose.project=" + project


def inventory():
    ids = run("docker", "ps", "-aq", "--filter", owner).splitlines()
    return {c["Config"]["Labels"]["com.docker.compose.service"]:c for c in json.loads(run("docker", "inspect", *ids))}


def routes():
    web = "http://127.0.0.1:" + env["PROD_WEB_PORT"]
    api = "http://127.0.0.1:" + env["PROD_API_PORT"]
    with urllib.request.urlopen(api + "/api/v1/events", timeout=6) as r:
        assert any(e["id"] == "print-studio" for e in json.load(r))
    with urllib.request.urlopen(web + "/events/print-studio", timeout=6) as r:
        html = r.read().decode()
        assert "<h1" in html and "Студия печатной графики" in html


with tempfile.TemporaryDirectory() as work:
    env["TEST_STATE"] = work
    write_export(Path(work)/"events.json", json.loads((root/"infra/source/events.json").read_text()))
    (Path(work)/"events.json").chmod(0o644)
    for kind in ("volume", "network"):
        assert not run("docker", kind, "ls", "-q", "--filter", "name=" + project)
    assert not run("docker", "ps", "-aq", "--filter", owner)
    try:
        run(*fixture, "up", "--pull", "never", "--no-build", "-d", "upstream", "relay", deadline=60)
        run("make", deadline=2700)
        first = inventory()
        assert all(not c["HostConfig"]["PortBindings"] for k,c in first.items() if k != "entry")
        for port,key in [("3000/tcp","PROD_WEB_PORT"),("8080/tcp","PROD_API_PORT")]:
            assert first["entry"]["NetworkSettings"]["Ports"][port] == [{"HostIp":"127.0.0.1","HostPort":env[key]}]
        assert all(first[k]["Config"]["Image"] == first[k]["Image"] for k in ("web","api","init","payment-refunds"))
        routes()
        run("make", deadline=90)
        assert {k:c["Id"] for k,c in first.items()} == {k:c["Id"] for k,c in inventory().items()}
        run(*compose, "stop", "--timeout", "3", "payment-refunds")
        try:
            run("make", deadline=30)
        except subprocess.CalledProcessError:
            routes()
        else:
            raise AssertionError("Остановленный обработчик возвратов не обнаружен")
        run(*compose, "start", "payment-refunds")
        env.update(EVENTHUB_GREEN_WEB=first["web"]["Image"], EVENTHUB_GREEN_API=first["api"]["Image"])
        run(*compose, "--profile", "candidate", "up", "--no-deps", "--no-build", "-d", "--wait",
            "api-green", "http-green", "web-green", deadline=120)
        second = inventory()
        for k in first:
            assert first[k]["Id"] == second[k]["Id"]
        for k in ("api-green","http-green","web-green"):
            assert not second[k]["HostConfig"]["PortBindings"]
        assert run(*compose, "exec", "-T", "http-green", "grep", "-F", "set $fpm api-green:9000;",
                   "/etc/nginx/conf.d/default.conf")
        assert "API_BASE_URL=http://http-green:8080" in second["web-green"]["Config"]["Env"]
        assert "Студия печатной графики" in run(*compose, "exec", "-T", "entry", "wget", "-qO-", "http://web-green:3000/events/print-studio")
        routes()
        sql = [*compose, "exec", "-T", "db", "psql", "-U", "postgres", "-d", "eventhub", "-Atqc"]
        run(*sql, "create table transfer_probe(id int primary key); insert into transfer_probe values(117)")
        archive = Path(work) / "database.dump"
        with archive.open("xb") as out:
            archive.chmod(0o600)
            subprocess.run([*compose, "exec", "-T", "db", "pg_dump", "-U", "postgres", "-Fc", "eventhub"],
                           stdout=out, env=env, cwd=root, check=True, timeout=45)
        run(*compose, "--profile", "candidate", "down", "--timeout", "3", deadline=100)
        run("make", deadline=240)
        assert run(*sql, "select id from transfer_probe") == "117"
        run(*compose, "down", "-v", "--timeout", "3", deadline=100)
        env.update(EVENTHUB_INITIAL_DUMP=str(archive), EVENTHUB_RELEASE_API_IMAGE=first["api"]["Image"],
                   EVENTHUB_RELEASE_WEB_IMAGE=first["web"]["Image"])
        run("make", deadline=240)
        assert run(*sql, "select id from transfer_probe") == "117"
        routes()
        try:
            run("make", deadline=30)
        except subprocess.CalledProcessError:
            pass
        else:
            raise AssertionError("Повторный импорт в существующий том не остановлен")
        del env["EVENTHUB_INITIAL_DUMP"]
        run(*compose, "down", "--timeout", "3", deadline=100)
        run("make", deadline=240)
        assert run(*sql, "select id from transfer_probe") == "117"
        run(*compose, "down", "-v", "--timeout", "3", deadline=100)
        archive.write_bytes(b"PGDMP")
        env["EVENTHUB_INITIAL_DUMP"] = str(archive)
        rejected = subprocess.run(["make"], env=env, cwd=root, capture_output=True, timeout=120)
        assert rejected.returncode and b"pg_restore:" in rejected.stderr
        run(*compose, "down", "--timeout", "3", deadline=100)
        del env["EVENTHUB_INITIAL_DUMP"]
        rejected = subprocess.run(["make"], env=env, cwd=root, capture_output=True, timeout=60)
        assert rejected.returncode and "Не подтверждена прежняя БД" in rejected.stderr.decode()
        assert inventory().keys() == {"upstream", "relay"}
        print(f"{project}: входы, повтор, второй комплект, сохранённый том, перенос pg_dump и запрет перезаписи: OK.")
    finally:
        run(*compose, "--profile", "candidate", "down", "-v", "--remove-orphans", "--timeout", "3", deadline=100)
        assert not run("docker", "ps", "-aq", "--filter", owner)
        for kind in ("network","volume"):
            assert not run("docker", kind, "ls", "-q", "--filter", owner)
