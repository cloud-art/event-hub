"""Передача одного владельца каждого обработчика под общей блокировкой выпуска."""
import io
import json
import os
import re
import subprocess
import tarfile
import time

import release_preflight


_COMMANDS = {service: ["php", "bin/"+script+".php"] for service, script in (
    ("account-mail", "account-mail"), ("confirmations", "confirmations"), ("exports", "participant-exports"),
    ("flag-sync", "registration-flags"), ("payment-notifications", "payment-notifications"),
    ("payment-reconciliation", "payment-reconciliation"), ("payment-refunds", "payment-refunds"))}
_COMMANDS["sync"] = ["sh", "bin/sync.sh"]
_HELPER = ["php", "bin/worker-boundary.php"]
_GEN = r"[0-9a-f]{32}"

class PendingConfirmation(RuntimeError):
    pass


def _run(*cmd, env=None, timeout=15):
    try:
        return subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              env=env, timeout=timeout).stdout
    except (OSError, subprocess.SubprocessError):
        raise RuntimeError("Команда передачи не завершилась; состояние нужно перечитать.") from None


def _inspect(project, service):
    ids = _run("docker", "ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project="+project,
               "--filter", "label=com.docker.compose.service="+service).splitlines()
    if not ids:
        return None
    if len(ids) != 1:
        raise RuntimeError("У обработчика несколько контейнеров: "+service)
    info, = json.loads(_run("docker", "container", "inspect", ids[0].decode()))
    if info["Config"]["Cmd"] != _COMMANDS[service]:
        raise RuntimeError("Неизвестная команда обработчика: "+service)
    return info


def _token(cid, name):
    archive = _run("docker", "cp", cid+":/tmp/eventhub-worker-v1/"+name, "-")
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        entry, = tar.getmembers()
        if not entry.isfile() or entry.size != 32:
            raise RuntimeError("Некорректная квитанция обработчика.")
        return tar.extractfile(entry).read().decode("ascii")


def _finished(info, generation=None):
    cid = info["Id"]
    if (info["State"]["Status"] != "exited" or info["State"]["ExitCode"] != 73
            or info["State"]["OOMKilled"] or info["HostConfig"]["RestartPolicy"]["Name"] != "no"):
        raise RuntimeError("Нет подтверждения завершения взятой работы.")
    ack = _token(cid, "ack")
    if not re.fullmatch(_GEN, ack) or ack != _token(cid, "ready") or (generation and generation != ack):
        raise RuntimeError("Завершение подтвердил не тот запуск обработчика.")


def _ready(cid):
    return bool(re.fullmatch(_GEN, _run("docker", "exec", cid, *_HELPER, "ready").decode().strip()))


def _drain(project, service, info):
    cid = info["Id"]
    generation = None
    if info["State"]["Status"] == "running":
        if info["HostConfig"]["RestartPolicy"]["Name"] != "no":
            if not _ready(cid):
                raise RuntimeError("Обработчик не поддерживает передачу.")
            _run("docker", "update", "--restart=no", cid)
        # После прерывания запрос мог уже привести к штатному выходу.
        try:
            generation = _run("docker", "exec", cid, *_HELPER, "request").decode().strip()
        except RuntimeError:
            generation = None
            current = _inspect(project, service)
            if not current or current["Id"] != cid or current["State"]["Status"] != "exited":
                raise
        if generation is not None and not re.fullmatch(_GEN, generation):
            raise RuntimeError("Не подтверждён запрос завершения.")
        until = time.monotonic()+65
        while True:
            info = _inspect(project, service)
            if not info or info["Id"] != cid:
                raise RuntimeError("Владелец обработчика неожиданно изменился.")
            if info["State"]["Status"] != "running":
                break
            if time.monotonic() >= until:
                raise RuntimeError("Текущая операция не завершилась. Процесс не остановлен.")
            time.sleep(.5)
    _finished(info, generation)


def _supports_pending(image):
    expr = ('require "vendor/autoload.php"; '
            '$k="App\\\\Registration\\\\ConfirmationDelivery::RETRIES_PENDING_STREAM_TOKEN"; '
            'echo defined($k) && constant($k) === true ? "yes" : "no";')
    return _run("docker", "run", "--rm", "--network", "none", "--pull=never", "--read-only",
                "--entrypoint", "php", image, "-r", expr) == b"yes"


def _allow_confirmations(compose, env, target, info):
    if _supports_pending(target):
        return
    try:
        # Старые схемы не имеют колонки 048. Ошибка чтения не равна пустой очереди.
        query = ("SELECT NOT EXISTS (SELECT FROM registration_confirmations c WHERE sent_at IS NULL "
                 "AND to_jsonb(c)->>'pending_stream_token' IS NOT NULL)")
        clear = _run(*compose, "exec", "-T", "db", "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
                     "-U", "postgres", "-d", "eventhub", "-c", query, env=env)
        if clear.strip() != b"t":
            raise PendingConfirmation("Очередь повторной доставки не подтверждена пустой; откат запрещён.")
    except RuntimeError:
        # В том числе при recover после неудачного выпуска: дать прежнему владельцу завершить письмо.
        if info and info["State"]["Status"] != "created" and _supports_pending(info["Image"]):
            _run("docker", "start", info["Id"])
            _run("docker", "update", "--restart=unless-stopped", info["Id"])
        raise


def handoff(project, compose, old_api_image, new_api_image):
    """Также для возврата: передать обратную пару ID, очередь и её сроки не трогать."""
    lock = release_preflight._held.get(project)
    if not lock or lock[0] != os.getpid():
        raise RuntimeError("Передача требует guard(project).")
    pair = {old_api_image, new_api_image}
    if not all(re.fullmatch(release_preflight._ID, image) for image in pair):
        raise RuntimeError("Нужны неизменяемые ID образов.")
    env = {**os.environ, "EVENTHUB_WORKER_API":new_api_image, "COMPOSE_REMOVE_ORPHANS":"0"}
    config = json.loads(_run(*compose, "config", "--format", "json", env=env))
    if config["name"] != project:
        raise RuntimeError("Compose относится к другому проекту.")
    for service, cmd in _COMMANDS.items():
        s = config["services"][service]
        if (s["image"] != new_api_image or s["command"] != cmd or s.get("restart") != "unless-stopped"
                or s.get("scale", 1) != 1 or s.get("deploy", {}).get("replicas", 1) != 1):
            raise RuntimeError("Не подтверждена конфигурация единственного обработчика: "+service)
    record = lock[1]/"worker-transfer.json"
    saved = json.loads(record.read_text()) if record.exists() else {}
    if saved and (saved.get("service") not in _COMMANDS or saved.get("image") not in pair
                  or not re.fullmatch(r"[a-f0-9]{64}", saved.get("id",""))):
        raise RuntimeError("Сохранена передача другой пары версий.")
    # Сначала проверить весь набор, в том числе старые образы без протокола.
    for service in _COMMANDS:
        info = _inspect(project, service)
        if not info and saved.get("service") == service:
            continue
        if not info or info["Image"] not in pair:
            raise RuntimeError("Неизвестный владелец обработчика: "+service)
        if info["State"]["Status"] == "created" and saved.get("service") == service and info["Id"] != saved["id"]:
            continue  # Compose успел создать замену, но ещё не запускал её.
        if info["State"]["Status"] == "running" and info["HostConfig"]["RestartPolicy"]["Name"] == "unless-stopped":
            if not _ready(info["Id"]):
                raise RuntimeError("Не подтверждена готовность обработчика: "+service)
        elif info["State"]["Status"] != "running":
            _finished(info)
        elif info["HostConfig"]["RestartPolicy"]["Name"] != "no":
            raise RuntimeError("Неизвестный режим перезапуска: "+service)
    if _run("docker","run","--rm","--network","none","--pull=never","--read-only","--entrypoint","php",
            new_api_image, "bin/worker-boundary.php","version").strip() != b"1":
        raise RuntimeError("Кандидат не поддерживает передачу.")
    # Сначала закрыть начатый переход, не перезаписывая его квитанцию другим сервисом.
    order = sorted(_COMMANDS, key=lambda service: service != saved.get("service"))
    for service in order:
        try:
            info = _inspect(project, service)
            if info and info["Image"] == new_api_image and info["State"]["Status"] == "running" and (
                    info["HostConfig"]["RestartPolicy"]["Name"] == "unless-stopped" and _ready(info["Id"])):
                if saved.get("service") == service:
                    record.unlink()
                continue
            if info:
                if info["Image"] not in pair:
                    raise RuntimeError("Изменился образ владельца.")
                never_started = (info["State"]["Status"] == "created" and saved.get("service") == service
                                 and info["Id"] != saved["id"])
                if not never_started:
                    _drain(project, service, info)
                    # До удаления записываем право восстановить ровно этот отсутствующий сервис.
                    tmp = record.with_suffix(".tmp")
                    tmp.write_text(json.dumps({"service":service, "id":info["Id"], "image":info["Image"]}))
                    tmp.replace(record)
            elif saved.get("service") != service:
                raise RuntimeError("Прежний владелец пропал без квитанции.")
            if service == "confirmations":
                _allow_confirmations(compose, env, new_api_image, info)
            if info:
                _run("docker", "rm", info["Id"])  # Без -f: работающий контейнер удалить невозможно.
            _run(*compose, "up", "-d", "--no-deps", "--no-recreate", "--no-build", "--pull", "never",
                 service, env=env, timeout=45)
            until = time.monotonic()+30
            while True:
                target = _inspect(project, service)
                if not target or target["Image"] != new_api_image or target["State"]["Status"] != "running":
                    raise RuntimeError("Не подтверждён новый владелец.")
                try:
                    ready = _ready(target["Id"])
                except RuntimeError:
                    ready = False
                if ready and target["HostConfig"]["RestartPolicy"]["Name"] == "unless-stopped":
                    break
                if time.monotonic() >= until:
                    raise RuntimeError("Новый обработчик не подтвердил готовность.")
                time.sleep(.5)
            record.unlink()
        except RuntimeError as err:
            raise type(err)(f"Передача {service}: {err}") from None
