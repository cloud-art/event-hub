"""Проверка уже работающей одноразовой копии. Не устанавливает и не запускает CMS."""
import json
import fcntl
import os
import re
import secrets
import signal
import subprocess
from pathlib import Path


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def docker(*args, data=None):
    return subprocess.check_output(["docker", *args], input=data, text=True, timeout=20).strip()


def inspect(kind, name):
    return json.loads(docker(kind, "inspect", name))[0]


def run():
    project = os.getenv("LOGIN_PROJECT", "")
    require(re.fullmatch(r"reviewroles-[0-9a-f]{24}", project), "Нужен уникальный LOGIN_PROJECT=reviewroles-<24 hex>.")
    root = Path.cwd()
    lock = os.open(root, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        run_locked(project, root)
    finally:
        os.close(lock)


def inspect_copy(project, root):
    bx = project + "-bx"
    api = bx + "-catalog"
    network = bx + "-content"
    extra = {}
    for service, owner in (("cms", bx), ("export", bx), ("db", bx), ("api", api), ("db", api),
                           ("sync", api), ("participant-exports", api)):
        ids = docker("ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project="+owner,
                     "--filter", "label=com.docker.compose.service="+service).splitlines()
        require(len(ids) == 1, f"Нужен один контейнер {owner}/{service}.")
        info = inspect("container", ids[0])
        labels = info["Config"]["Labels"]
        expected = root / "apps/bitrix" if owner == bx else root
        require(Path(labels["com.docker.compose.project.working_dir"]).resolve() == expected
                and info["State"]["Running"], f"Чужой каталог или остановлен {service}.")
        extra[owner, service] = info

    for owner, service, dest, vol in ((bx,"cms","/www","www"), (bx,"export","/www","www"),
                                      (bx,"db","/var/lib/mysql","db"), (api,"db","/var/lib/postgresql/data","postgres")):
        mount, = [m for m in extra[owner, service]["Mounts"] if m["Destination"] == dest]
        require(mount["Type"] == "volume" and mount["Name"] == owner+"_"+vol, "Не выделенный том: "+dest)
        volume = inspect("volume", mount["Name"])
        require(volume["Driver"] == "local" and not volume["Options"]
                and volume["Labels"]["com.docker.compose.project"] == owner, "Том не принадлежит копии.")
    for net, owners in ((network,{bx,api}), (bx+"_default",{bx}), (api+"_default",{api})):
        info = inspect("network", net)
        require(info["Labels"]["com.docker.compose.project"] == (api if net == api+"_default" else bx),
                "Чужая сеть: "+net)
        for cid in info["Containers"]:
            require(inspect("container", cid)["Config"]["Labels"].get("com.docker.compose.project") in owners,
                    "В сети есть посторонний контейнер: "+net)
    for owner, service in ((bx,"cms"), (bx,"export"), (api,"api"), (api,"sync")):
        require(network in extra[owner, service]["NetworkSettings"]["Networks"], "Нет общей сети копии: "+service)
    for service in ("api", "sync"):
        env = dict(s.split("=", 1) for s in extra[api, service]["Config"]["Env"])
        require(env.get("DB_DSN") == "pgsql:host=db;dbname=eventhub" and env.get("CONTENT_SOURCE") == "bitrix",
                "Нужна локальная база копии: "+service)
        if service == "sync":
            require(env.get("BITRIX_EXPORT_URL") in (None,"","http://export:8090/events"), "Источник вне копии.")

    state = root/".local-login"
    creds = [state/(kind+".json") for kind in ("organizer","admin")]
    for path in creds:
        require(path.resolve() == path and path.is_file() and path.stat().st_mode & 0o077 == 0,
                "Нужны закрытые реквизиты этой копии: "+str(path))
    return extra, creds


def run_locked(project, root):
    extra, creds = inspect_copy(project, root)
    bx = project + "-bx"
    api = bx + "-catalog"
    network = bx + "-content"
    email = json.loads(creds[0].read_text())["email"]
    key = "audit-"+secrets.token_hex(12)
    browser_image = inspect("image", bx+"-wizard:latest")["Id"]
    cms = extra[bx, "cms"]["Id"]
    export = extra[bx, "export"]["Id"]
    fixture = (root/"infra/login/tests/revoke-event.php").read_text()

    def event(action, *args):
        return docker("exec", "-i", "-e", "REVIEW_EVENT="+key, "-e", "REVIEW_ACTION="+action,
                      *args, cms, "php83", "-d", "short_open_tag=On", data=fixture)

    created = event("create", "-e", "REVIEW_EMAIL="+email)
    require(re.fullmatch(r"[1-9]\d*:[1-9]\d*", created), "CMS не подтвердила создание проверочной карточки.")
    item, owner = created.split(":")
    print("Тестовая карточка:", key, flush=True)
    args = ["docker","run","--rm","-i","--pull=never","--network",network,
            "-e","REVIEW_EVENT="+key,"--entrypoint","timeout"]
    bulk = os.getenv("REVIEW_EXPORT_15000") == "1"
    if bulk:
        args.extend(["-e","REVIEW_EXPORT_15000=1"])
    for path, dest in [(p,"/run/"+p.name) for p in creds] + [(root/"infra/login/tests/revoke.cjs","/opt/revoke.cjs")]:
        args.extend(["--mount",f"type=bind,src={path},dst={dest},readonly"])
    def revoke():
        event("revoke", "-e","REVIEW_ID="+item,"-e","REVIEW_OWNER="+owner)

    def seed():
        docker("exec", "-i", "-e", "REVIEW_EVENT="+key, "-e", "REVIEW_OWNER="+owner,
               extra[api, "api"]["Id"], "php", data=(root/"infra/login/tests/revoke-registrations.php").read_text())

    check_browser(args+[browser_image,"300","node","/opt/revoke.cjs"], export, revoke, seed if bulk else None)


def check_browser(args, export, revoke, seed=None):
    stopped = False
    revoked = False
    try:
        with subprocess.Popen(args, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as browser:
            order = iter((["seed"] if seed else []) + ["stop","start","revoke"])
            for line in browser.stdout:
                if not line.startswith("CONTROL "):
                    print(line.rstrip(), flush=True)
                    continue
                action = line.strip().removeprefix("CONTROL ")
                require(action == next(order, None), "Неожиданная команда проверки.")
                if action == "seed":
                    seed()
                elif action == "stop":
                    stopped = True
                    docker("stop", "-t", "3", export)
                elif action == "start":
                    docker("start", export)
                    stopped = False
                else:
                    revoke()
                    revoked = True
                browser.stdin.write("OK "+action+"\n")
                browser.stdin.flush()
            require(browser.wait(timeout=10) == 0 and revoked, "Проверка отзыва не завершилась.")
    finally:
        try:
            if stopped:
                docker("start", export)
        finally:
            if not revoked:
                revoke()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: exit(143))
    run()
