"""Приёмка на выделенных томах eventhub-sync-test; запуск из корня проекта."""
import json
import os
import subprocess
import time
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

project = os.getenv("BITRIX_PROJECT", "eventhub-sync-test")
assert project.startswith("eventhub-sync-test")
os.environ.update(BITRIX_PROJECT=project, BITRIX_CONTENT_NETWORK=project + "-content",
                  BITRIX_PORT="8282", API_PORT="8280", WEB_PORT="3280")
bx = ["docker", "compose", "-p", project, "--env-file", "apps/bitrix/.local/settings.env", "-f", "apps/bitrix/compose.yaml"]
catalog = ["docker", "compose", "-p", project + "-catalog", "-f", "compose.yaml", "-f", "compose.bitrix-catalog.yaml"]
api = "http://127.0.0.1:8280/api/v1/events"
web = "http://127.0.0.1:3280"
edit_js = Path("apps/bitrix/tests/edit-content.cjs").read_text()
stamp = str(time.time_ns())


def run(args, **kw):
    return subprocess.check_output(args, text=True, timeout=45, **kw).strip()


def mysql(sql):
    return run(bx + ["exec", "-T", "db", "sh", "-c",
                     'MYSQL_PWD="$MYSQL_PASSWORD" mysql -NB -ubx bx -e "$1"', "sh", sql])


def edit(xml, title, capacity="", withdraw=False):
    block, item = mysql("SELECT IBLOCK_ID,ID FROM b_iblock_element WHERE XML_ID='%s'" % xml).split()
    prop = mysql("SELECT ID FROM b_iblock_property WHERE CODE='HALL_CAPACITY' AND IBLOCK_ID=" + block) if capacity else ""
    output = run(bx + ["run", "--rm", "-T", "--no-deps", "--entrypoint", "node", "wizard", "-e",
                       edit_js, block, item, title, prop, capacity, "yes" if withdraw else "no"])
    return int(output.splitlines()[-1]) / 1000


def get(url):
    try:
        with urlopen(url, timeout=8) as res:
            return res.status, unescape(res.read().decode())
    except HTTPError as err:
        return err.code, err.read().decode()


def wait(predicate, seconds):
    deadline = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= deadline:
            raise TimeoutError("Ожидаемое состояние не достигнуто")
        time.sleep(.4)


def check(label, start, predicate):
    wait(predicate, max(0, start + 60 - time.time()))
    elapsed = time.time() - start
    assert elapsed <= 60, elapsed
    print(f"{label}: {elapsed:.1f} с", flush=True)


def visible(*values):
    s1, data = get(api + "/print-studio")
    s2, page = get(web + "/events/print-studio")
    if (s1, s2) != (200, 200):
        return False
    event = json.loads(data)
    fields = [event["title"], event["venue"], *event["speakers"]]
    return all(v in fields and v in page for v in values)


class PageText(HTMLParser):
    def __init__(self, body):
        super().__init__()
        self.parts = []
        self.feed(body)

    def handle_data(self, data):
        self.parts.append(data)


def capacity_on_page(value):
    code, page = get(web + "/events/print-studio")
    return code == 200 and f"Вместимость зала: {value}" in "".join(PageText(page).parts)


def logs():
    return run(catalog + ["logs", "--tail", "40", "--no-log-prefix", "sync"])


assert get("http://127.0.0.1:8282/local/modules/eventhub.content/export.php")[0] == 404
public_status, public_body = get("http://127.0.0.1:8282/events")
assert public_status == 404 or (public_body.lstrip().startswith("<") and "print-studio" not in public_body)
assert len(json.loads(run(["make", "-s", "bitrix-export"]))) == 3
previous = logs()
wait(lambda: logs() != previous and "status=ok" in logs().splitlines()[-1], 50)
assert json.loads(get(api + "/city-archive")[1])["hallCapacity"] == 20
assert "Вместимость зала" in get(web + "/events/city-archive")[1]
title = "Название " + stamp
capacity = 36 if json.loads(get(api + "/print-studio")[1]).get("hallCapacity") == 35 else 35
t = edit("print-studio", title, str(capacity))
check("Название и вместимость", t, lambda: visible(title) and
      json.loads(get(api + "/print-studio")[1]).get("hallCapacity") == capacity and
      capacity_on_page(capacity))
for xml, label in [("anna-belova", "Спикер"), ("print-workshop", "Площадка")]:
    name = label + " " + stamp
    t = edit(xml, name)
    check(label, t, lambda: visible(name))
assert [e["id"] for e in json.loads(get(api)[1])].count("print-studio") == 1

# Некорректная вместимость отклоняется ещё в CMS.
edit("print-studio", "Ошибка " + stamp, "1.5")
source = json.loads(run(["make", "-s", "bitrix-export"]))
saved = next(row for row in source if row["id"] == "print-studio")
assert (saved["title"], saved["hallCapacity"]) == (title, capacity)
assert visible(title)
run(bx + ["stop", "export"])
try:
    repaired = "Исправлено " + stamp
    edit("print-studio", repaired, "0")
    failed = subprocess.run(catalog + ["exec", "-T", "sync", "sh", "bin/sync.sh", "once"],
                            capture_output=True, text=True, timeout=32)
    assert failed.returncode == 1 and "чтение источника" in failed.stderr
    assert visible(title)
finally:
    start = time.time()
    run(bx + ["start", "export"])
check("Восстановление", start, lambda: visible(repaired) and capacity_on_page(0))
run(catalog + ["restart", "sync"])
t = edit("print-studio", repaired, withdraw=True)


def withdrawn():
    for root in [api, web + "/events"]:
        code, body = get(root + "/print-studio")
        if code != 410 or repaired in body:
            return False
        for item in ["draft-session", "unknown-id"]:
            assert get(root + "/" + item)[0] == 404
    return "print-studio" not in get(api)[1] and 'href="/events/print-studio"' not in get(web)[1]


check("Снятие публикации", t, withdrawn)
