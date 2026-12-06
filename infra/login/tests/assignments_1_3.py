"""Приёмка 1.3 в отдельно установленной одноразовой CMS; запуск см. в assignments-1-3.md."""
import argparse
import fcntl
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time

from revoke import docker, inspect, inspect_copy, require


HERE = Path(__file__).resolve().parent
REQUIRED = "print-studio"
FOREIGN = "city-archive"
DENIED = "Не подтверждено назначение из Битрикса."


def directory(path, project):
    root = Path(path).resolve(strict=True)
    original = HERE.parents[2]
    require(root != original and original not in root.parents and root not in original.parents,
            "Нужен отдельный каталог одноразового клона.")
    require(re.fullmatch(r"reviewroles-[0-9a-f]{24}", project), "Неверное имя одноразового проекта.")
    for name in (".local-login/demo-staff", ".local-login/account.json", ".local-login/organizer.json",
                 ".local-login/admin.json", ".local-login/status-token", ".local-login/gateway-secret",
                 "apps/bitrix/.local/settings.env", "apps/bitrix/.local/business_encode.tar.gz"):
        file = root/name
        require(file.resolve() == file and file.is_file() and file.stat().st_size, "Нет файла копии: "+name)
    require((root/".local-login/demo-staff").read_text().strip() == project+"-bx"
            and not (root/".local-login/build-pending").exists(), "Первичная подготовка копии не завершена.")
    require(not (root/".env").exists(), "Не поддерживаются переопределения Compose из .env.")
    return root


def check_copy(root, project):
    info, creds = inspect_copy(project, root)
    bx, api = project+"-bx", project+"-bx-catalog"
    ports = {}
    for service, owner, internal in (("cms",bx,8080), ("api",api,8080), ("web",api,3000),
                                     ("gateway",api,8080), ("mailpit",api,8025)):
        if (owner, service) not in info:
            ids = docker("ps","-aq","--filter","label=com.docker.compose.project="+owner,
                         "--filter","label=com.docker.compose.service="+service).splitlines()
            require(len(ids) == 1, "Не найден сервис копии: "+service)
            info[owner, service] = inspect("container", ids[0])
        entry = info[owner, service]
        require(entry["State"]["Running"] and Path(entry["Config"]["Labels"]["com.docker.compose.project.working_dir"])
                == (root/"apps/bitrix" if owner == bx else root), "Чужой сервис: "+service)
        bindings = entry["NetworkSettings"]["Ports"][f"{internal}/tcp"]
        require(len(bindings or []) == 1 and bindings[0]["HostIp"] == "127.0.0.1", "Нужен порт localhost: "+service)
        ports[service] = int(bindings[0]["HostPort"])
    for volume, owner in ((bx+"_www",bx),(bx+"_db",bx),(api+"_postgres",api)):
        for cid in docker("ps","-aq","--filter","volume="+volume).splitlines():
            require(inspect("container",cid)["Config"]["Labels"].get("com.docker.compose.project") == owner,
                    "Том подключён к чужому контейнеру.")
    for (owner, service), entry in info.items():
        allowed = {owner+"_default", bx+"-content"}
        if owner == api:
            allowed.add(api+"_doubles")
        require(set(entry["NetworkSettings"]["Networks"]) <= allowed, "Посторонняя сеть: "+service)
    double = inspect("network",api+"_doubles")
    require(double["Internal"] and double["Labels"].get("com.docker.compose.project") == api and
            all(inspect("container",cid)["Config"]["Labels"].get("com.docker.compose.project") == api
                for cid in double["Containers"]), "Почтовая сеть не изолирована.")
    mysql = info[bx,"db"]["NetworkSettings"]["Networks"][bx+"_default"]["IPAddress"]
    require(mysql and docker("exec",info[bx,"cms"]["Id"],"php83","-r",
            """$s=require '/www/bitrix/.settings.php'; $c=$s['connections']['value']['default'] ?? [];
            if (($c['host'] ?? '') !== 'db' || ($c['database'] ?? '') !== 'bx'
                || gethostbyname('db') !== $argv[1]) exit(1); echo 'local';""",mysql) == "local",
            "CMS не указывает на MySQL этой копии.")
    return info[bx,"cms"]["Id"], ports, creds


def http(port, method, path, token=None, body=None, raw=False):
    conn = HTTPConnection("127.0.0.1",port,timeout=4)
    headers = {"Content-Type":"application/json"}
    if token:
        headers["Authorization"] = "Bearer "+token
    try:
        conn.request(method,path,body=json.dumps(body) if body is not None else None,headers=headers)
        reply = conn.getresponse()
        data = reply.read()
        return reply.status, data if raw or not data else json.loads(data)
    finally:
        conn.close()


def wait_for(check, seconds=60):
    deadline = time.monotonic()+seconds
    while True:
        passed = check()
        if passed and time.monotonic() <= deadline:
            return
        require(time.monotonic() < deadline, "Не получен ожидаемый результат за минуту.")
        time.sleep(0.5)


def make(root, project, ports, target, negative=False):
    names = {"cms":"CMS","api":"API","web":"WEB","gateway":"GATEWAY","mailpit":"MAILPIT"}
    env = {k:os.environ[k] for k in ("PATH","HOME") if k in os.environ}
    env.update({f"LOGIN_{names[k]}_PORT":str(port) for k,port in ports.items()})
    env["LOGIN_PROJECT"] = project
    limit = 3600 if target == "demo" else 600
    result = subprocess.run(["timeout","-k","15",str(limit),"make",target],cwd=root,env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,timeout=limit+25)
    if negative:
        require(result.returncode == 2 and DENIED.encode() in result.stdout.splitlines(),
                "Не подтверждён именно отказ make demo из-за назначения.")
    else:
        require(result.returncode == 0, f"make {target}: код {result.returncode}.")


def run(root, project):
    def preflight():
        require(docker("context","show") == "default", "Нужен локальный Docker по умолчанию.")
        cms, ports, creds = check_copy(directory(root,project),project)
        status, _ = http(ports["cms"],"GET","/bitrix/admin/index.php?lang=ru",raw=True)
        require(status == 200, "Установленная административная страница CMS не подтверждена.")
        return cms, ports, creds

    cms, ports, creds = preflight()
    accounts = [json.loads(p.read_bytes()) for p in creds]

    def cms_action(action, fixture="assignments-1-3.php", **values):
        args = ["exec","-i","-e","REVIEW_ACTION="+action]
        for name,value in values.items():
            args.extend(["-e","REVIEW_"+name+"="+value])
        return docker(*args,cms,"php83","-d","short_open_tag=On",data=(HERE/fixture).read_text())

    def call(method,path,token=None,body=None,raw=False):
        return http(ports["api"],method,"/api/v1/"+path,token,body,raw)

    def login():
        tokens = []
        for account in accounts:
            code, reply = call("POST","sessions/token",body=account)
            require(code == 200 and reply.get("access_token"), "Не удалось войти с исходными реквизитами.")
            tokens.append(reply["access_token"])
        return tokens

    def ids():
        code, result = call("GET","organizer/events",organizer)
        require(code == 200, "Список назначений недоступен.")
        return sorted(e["id"] for e in result["events"])

    def file(key, token):
        base = f"organizer/events/{key}/exports"
        status, result = call("POST",base,token)
        require(status == 202, "Выгрузка не принята.")
        path = base+"/"+result["id"]+"/file"
        def ready():
            code, data = call("GET",path,token,raw=True)
            require(code in (200,409), "Выгрузка недоступна.")
            return code == 200 and data.startswith(b"\xef\xbb\xbf")
        wait_for(ready)
        return path

    def access(path, token):
        return call("GET",path,token,raw=True)[0]

    def check_foreign():
        for path in (foreign_list,foreign_file):
            require(access(path,admin) == 200 and access(path,organizer) == 403,
                    "Не совпали права администратора и организатора по чужому событию.")

    owner = cms_action("read")
    require(re.fullmatch(r"[1-9]\d*",owner), "Нет исходного владельца print-studio.")
    def assigned():
        return json.loads(cms_action("assigned",OWNER=owner))

    organizer, admin = login()
    require(assigned() == ids() == [REQUIRED], "Исходное назначение должно быть ровно одно: print-studio.")
    foreign_list = f"organizer/events/{FOREIGN}/participants"
    foreign_file = file(FOREIGN,admin)
    check_foreign()
    key = "audit-"+secrets.token_hex(12)
    created = cms_action("create","revoke-event.php",EVENT=key,EMAIL=accounts[0]["email"])
    require(re.fullmatch(r"[1-9]\d*:"+owner,created), "Вторая карточка не назначена исходному организатору.")
    both = sorted([REQUIRED,key])
    wait_for(lambda: ids() == both)

    def refresh():
        nonlocal cms, organizer, admin
        cms, current, paths = preflight()
        require(current == ports and [json.loads(p.read_bytes()) for p in paths] == accounts,
                "Изменились порты или реквизиты копии.")
        organizer, admin = login()

    refresh()
    make(root,project,ports,"demo")
    refresh()
    require(assigned() == ids() == both, "Повтор не сохранил оба назначения.")
    check_foreign()
    old_file = file(REQUIRED,organizer)
    make(root,project,ports,"demo-check-revoke")
    refresh()
    require(assigned() == ids() == both, "После проверки свежести не восстановились исходные права.")
    old_list = f"organizer/events/{REQUIRED}/participants"
    require(all(access(p,organizer) == 200 for p in (old_list,old_file)), "Нет доступа перед отзывом.")
    start = time.monotonic()
    cms_action("revoke",OWNER=owner)
    def revoked():
        return (ids() == [key] and access(old_list,organizer) == 403 and access(old_file,organizer) == 403
                and access(f"organizer/events/{key}/participants",organizer) == 200)
    wait_for(revoked,60-(time.monotonic()-start))
    require(cms_action("read") == "" and assigned() == [key], "Не подтверждён отзыв в CMS.")
    refresh()
    make(root,project,ports,"demo",negative=True)
    refresh()
    require(cms_action("read") == "" and assigned() == [key] and revoked(), "Неуспешный повтор изменил права.")
    check_foreign()
    print("Оба повтора, чужие список и файл, потеря свежести и сохранение отзыва проверены.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--licensed-disposable-copy",required=True)
    args = parser.parse_args()
    project = os.environ.get("LOGIN_PROJECT","")
    root = directory(args.licensed_disposable_copy,project)
    require(not any(k in os.environ for k in ("DOCKER_HOST","DOCKER_CONTEXT","DOCKER_CONFIG","BITRIX_ACCEPT_LICENSE")),
            "Не задавайте адрес Docker или флаг принятия лицензии.")
    # Отдельная блокировка: настоящий make demo самостоятельно блокирует каталог клона.
    with (root/".local-login/demo-staff").open() as marker:
        fcntl.flock(marker,fcntl.LOCK_EX | fcntl.LOCK_NB)
        run(root,project)
