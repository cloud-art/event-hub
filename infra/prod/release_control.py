"""Переключение двух комплектов. Вызывать только внутри release_preflight.guard."""
from datetime import datetime, timezone
import hashlib
from html.parser import HTMLParser
import json
import os
import re
import subprocess
import time
from urllib.parse import quote

import release_preflight
from release_workers import PendingConfirmation


SLOTS = ("blue", "green")
IMAGE = re.compile(r"sha256:[a-f0-9]{64}\Z")
DEFAULT_RETAIN_SECONDS = 1800  # Параметр оператора, не гарантия доступности.


def names(slot):
    if slot not in SLOTS:
        raise RuntimeError("Неизвестный комплект.")
    suffix = "" if slot == "blue" else "-green"
    return tuple(name + suffix for name in ("api", "http", "web"))


def pin(slot, pair):
    if slot not in SLOTS or len(pair) != 2 or not all(IMAGE.fullmatch(x) for x in pair):
        raise RuntimeError("Некорректная запись версий.")
    for kind, image in zip(("API", "WEB"), pair):
        os.environ[f"EVENTHUB_{slot.upper()}_{kind}"] = image


class Card(HTMLParser):
    def __init__(self):
        super().__init__()
        self.heading = []
        self.inside = False
        self.asset = None
        self.next_data = False
        self.payload = []

    def handle_starttag(self, tag, attrs):
        if tag == "h1":
            self.inside = True
        if tag == "script":
            self.next_data = dict(attrs).get("id") == "__NEXT_DATA__"
        src = dict(attrs).get("src") or ""
        if tag == "script" and re.fullmatch(r"/_next/static/[\w./%~-]+\.js", src):
            self.asset = src

    def handle_endtag(self, tag):
        if tag == "h1":
            self.inside = False
        if tag == "script":
            self.next_data = False

    def handle_data(self, value):
        if self.inside:
            self.heading.append(value)
        if self.next_data:
            self.payload.append(value)


def route_config(slot, previous_build=None, active_build=None):
    web = names(slot)[2]
    other = names(SLOTS[1 - SLOTS.index(slot)])[2]
    rule = ""
    if previous_build:
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", previous_build):
            raise RuntimeError("Некорректный ID предыдущей сборки Next.js.")
        if previous_build != active_build:
            rule = f"~^/_next/data/{previous_build}/ {other}:3000;"
    content = (f"map $host $eventhub_slot {{ default {slot}; }}\n"
            f"map $host $eventhub_previous {{ default {int(bool(previous_build))}; }}\n"
            f"map $uri $eventhub_data_web {{ default {web}:3000; {rule} }}\n").encode()
    fingerprint = hashlib.sha256(content).hexdigest()
    return content + f"map $host $eventhub_generation {{ default {fingerprint}; }}\n".encode(), fingerprint


def existing_state(state, shared, running):
    if not state:
        raise RuntimeError("Нет состояния выпуска для существующей БД. Автоматический выбор bootstrap запрещён.")
    if state.get("active") not in SLOTS or state["active"] not in state.get("slots", {}):
        raise RuntimeError("Повреждено состояние комплекта.")
    pending = state.get("pending") or {}
    if pending and (pending.get("to") not in SLOTS or pending["to"] == state["active"] or
                    pending.get("phase") not in ("prepare", "switch", "workers", "recover", "cleanup")):
        raise RuntimeError("Повреждено намерение выпуска.")
    # Лишь во время передачи (или обратной передачи) worker может отсутствовать.
    required = {"db", "entry"} if pending.get("phase") in ("workers", "recover") else shared
    if required - running:
        raise RuntimeError("Не все службы действующего комплекта запущены. Маршрут не изменён.")
    return state


class Release:
    def __init__(self, project, compose):
        self.project = project
        self.compose = compose
        self.cmd = [*compose, "--profile", "candidate"]

    def run(self, *args, data=None, timeout=30):
        try:
            return subprocess.run([*self.cmd, *args], input=data, capture_output=True,
                                  check=True, timeout=timeout).stdout
        except subprocess.SubprocessError:
            # Не включать тело ответа, данные БД или окружение контейнера в журнал.
            raise RuntimeError("Не выполнена команда Compose: " + args[0]) from None

    def dbfile(self, script, data=None):
        return self.run("exec", "-T", "--user", "postgres", "db", "sh", "-ec",
                        'cd "$PGDATA"; umask 077; ' + script, data=data)

    def load(self):
        raw = self.dbfile('if test -f eventhub-release.json; then cat eventhub-release.json; fi')
        if not raw:
            return None
        try:
            state = json.loads(raw)
            if not isinstance(state, dict):
                raise ValueError
            return state
        except ValueError:
            raise RuntimeError("Нечитаемое состояние выпуска. Автоматический выбор bootstrap запрещён.") from None

    def save(self, s):
        self.dbfile("cat > eventhub-release.tmp && sync && mv eventhub-release.tmp eventhub-release.json && sync",
                    json.dumps(s, separators=(",", ":")).encode())

    def log(self, s, stage, outcome, reason=None):
        try:
            observed = self.slot()
        except RuntimeError:
            observed = None
        row = dict(time=datetime.now(timezone.utc).isoformat(), stage=stage, outcome=outcome,
                   committed=s["active"], observed=observed, slots=s["slots"], target=(s.get("pending") or {}).get("to"),
                   target_images=(s.get("pending") or {}).get("pair"))
        if reason:
            row["reason"] = reason
        line = json.dumps(row, ensure_ascii=False)
        self.dbfile("cat >> eventhub-release.jsonl && sync", (line + "\n").encode())
        print(line, flush=True)

    def slot(self):
        slot = self.run("exec", "-T", "entry", "wget", "-T", "3", "-qO-", "http://127.0.0.1:8099/slot").decode().strip()
        if slot not in SLOTS:
            raise RuntimeError("Неизвестный фактический маршрут.")
        return slot

    def write_route(self, target, previous_build=None, active_build=None, offline=False):
        args = (("run", "--rm", "--no-deps", "-T", "--entrypoint", "sh", "entry") if offline
                else ("exec", "-T", "entry", "sh"))
        content, generation = route_config(target, previous_build, active_build)
        self.run(*args, "-ec", "cd /etc/eventhub/route; cat > current.tmp && mv current.tmp current.conf && sync",
                 data=content)
        return generation

    def route(self, target, previous_build=None, active_build=None):
        generation = self.write_route(target, previous_build, active_build)
        self.run("exec", "-T", "entry", "nginx", "-t")
        self.run("exec", "-T", "entry", "nginx", "-s", "reload")
        for _ in range(25):
            if self.get("http://127.0.0.1:8099/generation").decode().strip() == generation and self.slot() == target:
                return
            time.sleep(.2)
        raise RuntimeError("Новый процесс nginx не подтвердил маршрут.")

    def drained(self):
        if b"worker process is shutting down" in self.run("exec", "-T", "entry", "ps", "-o", "args"):
            raise RuntimeError("Прежний nginx ещё обслуживает соединения.")

    def build_id(self, slot):
        build = self.run("exec", "-T", names(slot)[2], "cat", "/app/.next/BUILD_ID").decode().strip()
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", build):
            raise RuntimeError("Некорректный ID сборки Next.js.")
        return build

    def identity(self, slot, pair):
        api, _, web = names(slot)
        for service, image in zip((api, web), pair):
            cid = self.run("ps", "--status", "running", "-q", service).decode().strip()
            if not re.fullmatch("[a-f0-9]{12,64}", cid):
                raise RuntimeError("Нет единственного работающего контейнера " + service)
            actual = subprocess.check_output(["docker", "inspect", "-f", "{{.Image}}", cid],
                                             timeout=15, text=True).strip()
            if actual != image:
                raise RuntimeError("Версия контейнера не совпала: " + service)

    def get(self, url):
        return self.run("exec", "-T", "entry", "wget", "-T", "5", "-qO-", url, timeout=10)

    def probe(self, slot, pair, expected=None, entry=False):
        self.identity(slot, pair)
        api, http, web = names(slot)
        self.run("exec", "-T", http, "grep", "-Fxq", f"        set $fpm {api}:9000;", "/etc/nginx/conf.d/default.conf")
        if self.run("exec", "-T", web, "printenv", "API_BASE_URL").decode().strip() != f"http://{http}:8080":
            raise RuntimeError("SSR не привязан к API своего комплекта.")
        api_origin = "http://" + ("127.0.0.1" if entry else http) + ":8080"
        web_origin = "http://" + ("127.0.0.1" if entry else web) + ":3000"
        catalog = json.loads(self.get(api_origin + "/api/v1/events"))
        if not isinstance(catalog, list) or not catalog or not all(isinstance(e, dict) for e in catalog):
            raise RuntimeError("Каталог не содержит опубликованной контрольной карточки.")
        if expected is None:
            expected = [catalog[0]["id"], catalog[0]["title"]]
        if not all(isinstance(v, str) and v for v in expected) or not any(
                [e.get("id"), e.get("title")] == expected for e in catalog):
            raise RuntimeError("Контрольная карточка не совпала с каталогом.")
        card = Card()
        card.feed(self.get(web_origin + "/events/" + quote(expected[0], safe="")).decode())
        if "".join(card.heading).strip() != expected[1] or not card.asset:
            raise RuntimeError("HTML карточки не содержит ожидаемый заголовок и ресурс Next.js.")
        # Сравниваем байты реально выданного ресурса с файлом именно этой сборки.
        actual = self.get(web_origin + card.asset)
        file = self.run("exec", "-T", web, "cat", "/app/.next/" + card.asset.removeprefix("/_next/"))
        build = self.build_id(slot)
        if json.loads("".join(card.payload))["buildId"] != build or not actual or file != actual:
            raise RuntimeError("Не совпали ресурсы сборки Next.js.")
        return expected

    def transfer(self, old, new):
        from release_workers import handoff
        handoff(self.project, self.compose, old, new)

    def operate(self, s, requested, action, db):
        active = s["active"]
        other = SLOTS[1 - SLOTS.index(active)]
        old = s["slots"][active]
        for slot, pair in s["slots"].items():
            pin(slot, pair)
        seen = self.slot()
        pending = s.get("pending")
        if not pending and seen != active:
            raise RuntimeError("Сохранённый и действующий маршруты расходятся. Очистка запрещена.")
        if pending and (pending["to"] != other or seen not in (active, other)):
            raise RuntimeError("Нельзя подтвердить состояние прерванной операции.")
        if pending and pending["phase"] == "prepare" and seen != active:
            raise RuntimeError("Маршрут изменился до допуска. Состояние оставлено для диагностики.")
        if action == "cleanup" or pending and pending["phase"] == "cleanup":
            if (pending and pending["phase"] != "cleanup" or not s.get("previous")
                    or not s.get("retain_until") or time.time() < s["retain_until"]):
                raise RuntimeError("Период возврата не завершён или есть незавершённая операция.")
            if seen != active or s["previous"] != other:
                raise RuntimeError("Очистка неактивного комплекта не подтверждена.")
            self.probe(active, old, entry=True)
            if not pending or not pending.get("detached"):
                s["pending"] = {"phase": "cleanup", "to":other}
                self.save(s)
                self.route(active)
                s["pending"]["detached"] = True
                self.save(s)
            self.drained()
            remaining = [name for name in names(other) if self.run("ps", "-aq", name).strip()]
            if remaining:
                self.run("rm", "--stop", "--force", *remaining, timeout=120)
            s["previous"] = None
            s["pending"] = None
            s["slots"].pop(other, None)
            self.save(s)
            self.log(s, "cleanup", "ok")
            return
        if pending:
            if action not in ("resume", "update", pending["action"]) or requested and list(requested) != pending["pair"]:
                raise RuntimeError("Сначала завершите прежнюю операцию: EVENTHUB_RELEASE_ACTION=resume make.")
            target = pending["pair"]
        else:
            if action == "rollback":
                if s.get("previous") != other or not s.get("rollback_allowed", True):
                    raise RuntimeError("Нет подтверждённого предыдущего комплекта.")
                target = s["slots"][other]
            elif not requested or list(requested) == old:
                self.identity(active, old)
                return
            elif s.get("previous"):
                raise RuntimeError("Второй комплект сохранён для возврата; сначала завершите период хранения и cleanup.")
            else:
                target = list(requested)
            pending = dict(to=other, pair=target, action=action, phase="prepare")
            s["pending"] = pending
            self.save(s)
        pin(other, target)
        stage = pending["phase"]
        try:
            if stage == "prepare":
                if pending["action"] != "rollback":
                    stage = "preflight"
                    self.log(s, stage, "start")
                    self.identity(active, old)
                    release_preflight.check_update(self.project, db, old[0], target[0])
                    stage = "migration"
                    self.log(s, stage, "start")
                    os.environ["EVENTHUB_MIGRATION_API"] = target[0]
                    self.run("run", "--rm", "--no-deps", "-T", "init", timeout=120)
                    stage = "candidate-start"
                    self.drained()
                    self.run("up", "--no-deps", "--no-build", "-d", "--wait", "--wait-timeout", "90",
                             *names(other), timeout=120)
                stage = "candidate-probe"
                reference = (None if pending["action"] == "rollback"
                             else self.probe(active, old, entry=True))
                pending["reference"] = self.probe(other, target, reference)
                pending["old_build"] = self.build_id(active) if pending["action"] != "rollback" else s["builds"][active]
                pending["new_build"] = self.build_id(other)
                pending["phase"] = "switch"
                self.save(s)
            if pending["phase"] == "switch":
                stage = "switch"
                self.log(s, stage, "start")
                if self.slot() != other:
                    self.route(other, pending["old_build"], pending["new_build"])
                self.probe(other, target, pending["reference"], entry=True)
                pending["phase"] = "workers"
                self.save(s)
            if pending["phase"] == "workers":
                stage = "workers"
                if self.slot() != other:
                    raise RuntimeError("Маршрут не подтверждён перед передачей обработчиков.")
                pending["workers_started"] = True
                self.save(s)
                self.transfer(old[0], target[0])
                self.probe(other, target, pending["reference"], entry=True)
                committed = dict(s, active=other, previous=active, rollback_allowed=True, reference=pending["reference"],
                         builds={active:pending["old_build"], other:pending["new_build"]},
                         slots={**s["slots"], other:target}, pending=None,
                         retain_until=time.time() + int(os.environ.get("EVENTHUB_RELEASE_RETAIN_SECONDS", DEFAULT_RETAIN_SECONDS)))
                stage = "commit"
                self.save(committed)
                self.log(committed, stage, "ok")
                return
            if pending["phase"] != "recover":
                raise RuntimeError("Неизвестная стадия операции.")
        except (RuntimeError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
            if stage == "commit":
                raise RuntimeError("Не подтверждена запись состояния. Под блокировкой повторите resume.") from None
            reason = str(error) if isinstance(error, RuntimeError) else type(error).__name__
            self.log(s, stage, "failed", reason)
            if pending["phase"] == "prepare":
                s["pending"] = None
                self.save(s)
                raise RuntimeError(f"{stage}: {reason}; маршрут {active} не изменён.") from None
            pending["phase"] = "recover"
            pending["retry_rollback"] = pending["action"] == "rollback" and isinstance(error, PendingConfirmation)
            self.save(s)
        # Не восстанавливаем архив: обе версии продолжают работать с общей БД.
        self.route(active, pending["new_build"], pending["old_build"])
        self.probe(active, old, pending.get("reference"), entry=True)
        if pending.get("workers_started"):
            self.transfer(target[0], old[0])
        s["previous"] = other
        # При отказе отката восстанавливаем подтверждённый выпуск. Возврат можно повторить.
        s["rollback_allowed"] = pending.get("retry_rollback", False)
        s["slots"][other] = target
        s["builds"] = {active:pending["old_build"], other:pending["new_build"]}
        s["retain_until"] = time.time() + int(os.environ.get("EVENTHUB_RELEASE_RETAIN_SECONDS", DEFAULT_RETAIN_SECONDS))
        s["pending"] = None
        self.save(s)
        self.log(s, "recover", "ok")
        raise RuntimeError(f"Выпуск не завершён; подтверждён прежний маршрут {active}.")
