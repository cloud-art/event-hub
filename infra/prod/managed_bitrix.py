"""Первичная установка под блокировкой промышленного выпуска."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import shutil


EXPORT = "http://bitrix-export:8090/events"
ARCHIVE = "https://www.1c-bitrix.ru/download/files/business_encode.tar.gz"
DIGEST = "776874b8d45ebae148d50a37b7059a8296dacc8ffc6e910fb4d49295910a268e"


def configuration(required, fail, ports):
    passwords = [required(key) for key in ("BX_DB_PASSWORD", "BX_ADMIN_PASSWORD", "BX_ROOT_PASSWORD")]
    if min(map(len, passwords)) < 16 or len(set(passwords)) != 3:
        fail("BX_DB_PASSWORD / BX_ADMIN_PASSWORD / BX_ROOT_PASSWORD (разные, от 16 символов)")
    if not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]+", required("BX_ADMIN_EMAIL"), re.ASCII):
        fail("BX_ADMIN_EMAIL")
    port = os.getenv("BITRIX_PORT", "8182")
    if not re.fullmatch(r"[1-9][0-9]{0,4}", port) or int(port) > 65535 or port in ports:
        fail("BITRIX_PORT")
    return port


def run(stage, args, timeout=30, **kwargs):
    try:
        return subprocess.run(args, check=True, timeout=timeout, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, **kwargs).stdout.decode().strip()
    except (OSError, subprocess.SubprocessError):
        raise RuntimeError(f"Битрикс: не пройдена проверка «{stage}».") from None


def verify_export(rows, source):
    by_id = {row["id"]: row for row in rows}
    if len(by_id) != len(rows) or set(by_id) != {row["id"] for row in source}:
        raise RuntimeError("Выгрузка не подтвердила состав исходного набора.")
    for event in source:
        row = by_id[event["id"]]
        fields = ("published",) if not event["published"] and row.get("publicationOnly") else event.keys()
        if any(row.get(key) != event[key] for key in fields):
            raise RuntimeError("Выгрузка не подтвердила мероприятие и его связи.")


class Installation:
    def __init__(self, project, directory):
        self.project = project
        self.compose = ["docker", "compose", "--env-file", "/dev/null", "-p", project,
                        "-f", "compose.prod-bitrix.yaml", "--profile", "bitrix"]
        self.receipt = directory / "bitrix-phase"

    def mark(self, phase):
        tmp = self.receipt.with_suffix(".tmp")
        tmp.write_text(phase)
        tmp.replace(self.receipt)

    def command(self, stage, *args, **kwargs):
        return run(stage, [*self.compose, *args], **kwargs)

    def check_resources(self, app_exists, *, rollback=False):
        phase = self.receipt.read_text() if self.receipt.exists() else None
        names = set(run("тома Docker", ["docker", "volume", "ls", "-q"]).splitlines())
        volumes = [f"{self.project}_bitrix-{k}" for k in ("db", "www")]
        if phase is None and (app_exists or names.intersection(volumes)):
            raise RuntimeError("Есть прежняя установка без журнала CMS. Укажите её BITRIX_EXPORT_URL.")
        if phase not in (None, "unpacking", "database", "wizard", "seed", "seeded", "delivered"):
            raise RuntimeError("Неизвестный этап установки CMS.")
        if rollback and phase not in ("seeded", "delivered"):
            raise RuntimeError("Не подтверждена установка CMS для отката.")
        if phase in (None, "unpacking", "database", "wizard") and os.getenv("BITRIX_ACCEPT_LICENSE") != "1":
            raise RuntimeError("Для первой установки требуется BITRIX_ACCEPT_LICENSE=1.")
        if phase:
            for name in volumes:
                if name not in names:
                    if phase == "unpacking" or phase == "database" and name == volumes[0]:
                        continue
                    raise RuntimeError("Потерян том CMS. Создание замены запрещено.")
                info, = json.loads(run("принадлежность тома", ["docker", "volume", "inspect", name]))
                labels = info.get("Labels") or {}
                if (labels.get("com.docker.compose.project") != self.project or
                        labels.get("com.docker.compose.volume") != name[len(self.project)+1:]):
                    raise RuntimeError("Не подтверждён владелец тома CMS.")
        network = self.project + "_default"
        networks = run("сети Docker", ["docker", "network", "ls", "--format", "{{.Name}}"]).splitlines()
        if network not in networks:
            if rollback:
                raise RuntimeError("Не найдена сеть проекта.")
            # Compose сам назначает служебные метки. В проверочной модели нет томов.
            run("выделение подсети Docker", ["docker", "compose", "--env-file", "/dev/null", "-p", self.project,
                "-f", "infra/prod/bitrix-network.yaml", "run", "--rm", "-T", "--no-deps", "bitrix-network-check"],
                timeout=150)
        info, = json.loads(run("сеть проекта", ["docker", "network", "inspect", network]))
        labels = info["Labels"] or {}
        if labels.get("com.docker.compose.project") != self.project or labels.get("com.docker.compose.network") != "default":
            raise RuntimeError("Сеть принадлежит другому проекту.")
        return phase, names, volumes

    def prepare(self, app_exists, ports):
        phase, names, volumes = self.check_resources(app_exists)
        self.command("конфигурация", "config", "--quiet")
        for service in ("bitrix-unpack", "bitrix-wizard"):
            if run("незавершённый установщик", ["docker", "ps", "-q", "--filter",
                   f"label=com.docker.compose.project={self.project}", "--filter",
                   f"label=com.docker.compose.service={service}"]):
                raise RuntimeError("Установщик ещё работает. Дождитесь его завершения и повторите запуск.")
        for port, service in zip(ports, ("entry", "entry", "bitrix-admin")):
            owned = run("занятые порты", ["docker", "ps", "-q", "--filter",
                        f"label=com.docker.compose.project={self.project}", "--filter",
                        f"label=com.docker.compose.service={service}"])
            if owned:
                info, = json.loads(run("порты проекта", ["docker", "inspect", owned]))
                if any(b["HostIp"] == "127.0.0.1" and b["HostPort"] == port
                       for bindings in info["NetworkSettings"]["Ports"].values() for b in bindings or []):
                    continue
            with socket.socket() as sock:
                try:
                    sock.bind(("127.0.0.1", int(port)))
                except OSError:
                    raise RuntimeError(f"Порт {port} недоступен.") from None
        if phase in (None, "unpacking"):
            if volumes[0] in names:
                run("пустой том до установки БД", ["docker", "run", "--rm", "--pull=never", "--network", "none",
                    "--mount", f"type=volume,source={volumes[0]},target=/data,readonly",
                    "--entrypoint", "sh", "nginx:alpine", "-ec", 'test -z "$(ls -A /data)"'])
            with tempfile.TemporaryFile() as dist:
                local = os.environ.get("BITRIX_ARCHIVE")
                if local:
                    with open(local, "rb") as src:
                        shutil.copyfileobj(src, dist)
                else:
                    subprocess.run(["curl", "--proto", "=https", "-fsSL", "--max-time", "300", ARCHIVE],
                                   stdout=dist, check=True, timeout=310)
                dist.seek(0)
                digest = hashlib.sha256()
                for block in iter(lambda: dist.read(1024*1024), b""):
                    digest.update(block)
                if digest.hexdigest() != DIGEST:
                    raise RuntimeError("Не совпала контрольная сумма дистрибутива «Бизнес».")
                self.command("образы установки", "build", "cms", "bitrix-unpack", "bitrix-export", "bitrix-wizard", timeout=1200)
                self.command("образ БД", "pull", "bitrix-db", "bitrix-admin", timeout=300)
                disk = run("место Docker", ["docker", "run", "--rm", "--pull=never", "--network", "none",
                           "--entrypoint", "df", "nginx:alpine", "-Pk", "/"])
                ram = re.search(r"^MemAvailable:\s+(\d+) kB$", Path("/proc/meminfo").read_text(), re.M)
                if int(disk.splitlines()[-1].split()[-3]) < 2*1024**2 or not ram or int(ram[1]) < 2*1024**2:
                    raise RuntimeError("Для установки требуется не менее 2 ГиБ доступной памяти и места Docker.")
                self.mark("unpacking")
                dist.seek(0)
                self.command("распаковка", "run", "--rm", "-T", "--no-deps", "bitrix-unpack",
                             stdin=dist, timeout=300)
                self.mark("database")
            phase = "database"
        if phase == "database":
            self.command("создание БД", "up", "-d", "--wait", "bitrix-db", timeout=180)
            self.mark("wizard")
            phase = "wizard"
        else:
            # Не позволяем entrypoint MySQL инициализировать пустую подмену тома.
            run("проверка прежней БД", ["docker", "run", "--rm", "--pull=never", "--network", "none",
                "--mount", f"type=volume,source={volumes[0]},target=/data,readonly",
                "--entrypoint", "sh", "mysql:8.0", "-ec", "test -s /data/auto.cnf && test -s /data/ibdata1"])
        self.command("готовность CMS", "up", "-d", "--wait", "--no-recreate", "bitrix-db", "cms", timeout=210)
        sql = ("exec", "-T", "bitrix-db", "sh", "-ec",
               'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -h127.0.0.1 -ubx bx -BN -e "$1"', "sh")
        tables = self.command("схема CMS", *sql, "SHOW TABLES").splitlines()
        if phase == "wizard":
            mode = "verify" if tables else "install"
            self.command("мастер и вход в админку", "run", "--no-deps", "--rm", "-T", "bitrix-wizard", mode,
                         timeout=300)
            self.mark("seed")
        if phase in ("wizard", "seed"):
            # До публикации админки seed добавляет только отсутствующие элементы по XML_ID.
            self.command("первичное наполнение", "exec", "-T", "-e", "EVENTHUB_MANAGED_SEED=1", "cms", "php83", "-d", "short_open_tag=On",
                         "/www/local/modules/eventhub.content/seed.php", timeout=180)
        else:
            self.command("схема экспорта", "exec", "-T", "cms", "php83", "-d", "short_open_tag=On",
                         "/www/local/modules/eventhub.content/install-export-counter.php")
        installed = self.command("регистрация модуля", *sql, "SELECT COUNT(*) FROM b_module WHERE ID='eventhub.content'")
        if installed != "1":
            raise RuntimeError("Установка модуля не подтверждена. Проверьте незавершённое наполнение.")
        try:
            self.command("экспорт", "up", "-d", "--wait", "--no-recreate", "bitrix-export", timeout=150)
            if phase in ("wizard", "seed"):
                self.command("идентификаторы и связи CMS", "exec", "-T", "cms", "php83", "-d", "short_open_tag=On",
                             "/www/local/modules/eventhub.content/verify-seed.php")
                rows = json.loads(self.command("чтение экспорта", "exec", "-T", "cms", "wget", "-T", "15", "-qO-", EXPORT))
                verify_export(rows, json.loads(Path("infra/source/events.json").read_text()))
        except (RuntimeError, ValueError) as error:
            if phase not in ("wizard", "seed"):
                raise
            raise RuntimeError("Не подтверждено первичное наполнение. Сверьте XML_ID мероприятий, площадок, "
                               "спикеров и связи с infra/source/events.json в CMS, исправьте расхождения и "
                               "повторите запуск. Журнал и тома не удаляйте.") from error
        if phase in ("wizard", "seed"):
            self.mark("seeded")
        self.command("административный вход", "up", "-d", "--wait", "--no-deps", "bitrix-admin", timeout=120)
        port = ports[-1]
        if self.command("привязка админки", "port", "bitrix-admin", "80") != f"127.0.0.1:{port}":
            raise RuntimeError(f"Админка не привязана к 127.0.0.1:{port}.")
        page = run("вход с хоста", ["curl", "--noproxy", "*", "-fsS", "--max-time", "15",
                   f"http://127.0.0.1:{port}/bitrix/admin/index.php?lang=ru"])
        if "USER_LOGIN" not in page:
            raise RuntimeError(f"Админка не показала форму входа через 127.0.0.1:{port}.")
        return phase != "delivered"
