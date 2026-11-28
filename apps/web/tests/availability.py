"""Из корня проекта, только на выделенном стенде eventhub-seats с одним местом."""
import subprocess
import os
from pathlib import Path
from uuid import uuid4

api = "eventhub-seats-catalog-api-1"
key = uuid4().hex


def change(action):
    php = r'''
require "vendor/autoload.php";
$s = new App\Seats\SeatInventory(new PDO(getenv("DB_DSN"), getenv("DB_USER"), getenv("DB_PASSWORD")));
[$action, $key] = array_slice($argv, 1);
if ($action === "allocate") exit($s->allocate("print-studio", $key, [$key => "hall"], false) === "allocated" ? 0 : 1);
$s->release("print-studio", $key, $key);
'''
    subprocess.run(["docker", "exec", api, "php", "-r", php, action, key], check=True, timeout=5)


script = Path(__file__).with_suffix(".cjs").resolve()
with subprocess.Popen([
    "docker", "run", "--rm", "-i", "--network", "eventhub-seats-catalog_default",
    "-v", f"{script}:/opt/availability.cjs:ro", "--entrypoint", "node",
    os.environ.get("BROWSER_IMAGE", "eventhub-seats-wizard"), "/opt/availability.cjs",
], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1) as browser:
    try:
        for line in browser.stdout:
            action = line.strip()
            if action in ("allocate", "release"):
                change(action)
                browser.stdin.write("ok\n")
                browser.stdin.flush()
            else:
                print(action, flush=True)
        if browser.wait(timeout=5):
            raise RuntimeError("Проверка карточки не прошла")
    finally:
        browser.stdin.close()
        change("release")
