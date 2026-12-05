import os
import re
import subprocess
import sys
import time
from urllib.parse import urlsplit


def fail(name):
    sys.exit(f"Проверьте настройку {name}. Контейнеры не изменены.")


def required(name):
    value = os.getenv(name)
    if not value or value != value.strip() or any(ord(c) < 32 for c in value):
        fail(name)
    return value


def endpoint(name, schemes, origin=False):
    try:
        value = required(name)
        url = urlsplit(value)
        port = url.port
        if (url.scheme not in schemes or not url.hostname or port == 0
                or url.username is not None or url.password is not None or url.fragment
                or not re.fullmatch(r"[a-zA-Z0-9.-]+(?::[1-9][0-9]*)?", url.netloc)):
            fail(name)
        if origin and (value != f"https://{url.netloc}" or url.hostname in ("localhost", "127.0.0.1")):
            fail(name)
        return value
    except ValueError:
        fail(name)


web = endpoint("ACCOUNT_WEB_ORIGIN", {"https"}, True)
api = endpoint("ACCOUNT_API_ORIGIN", {"https"}, True)
if web == api:
    fail("ACCOUNT_API_ORIGIN (нужен отдельный адрес API)")
endpoint("BITRIX_EXPORT_URL", {"http", "https"})
required("BITRIX_STATUS_TOKEN")
endpoint("UNLEASH_FEATURES_URL", {"https", "http"})
required("UNLEASH_CLIENT_TOKEN")
required("REGISTRATION_EMPLOYEE_DOMAINS")
gateway = endpoint("GATEWAY_URL", {"http", "https"})
if gateway.rstrip("/") != f"{urlsplit(gateway).scheme}://{urlsplit(gateway).netloc}":
    fail("GATEWAY_URL")
endpoint("GATEWAY_PUBLIC_ORIGIN", {"https"}, True)
required("GATEWAY_SHOP_ID")
required("GATEWAY_SECRET")
endpoint("SMTP_URL", {"smtp", "smtps"})
if not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]+", required("MAIL_FROM"), re.ASCII):
    fail("MAIL_FROM")
for key in ("POSTGRES_PASSWORD", "EVENTHUB_DB_PASSWORD"):
    if len(required(key)) < 16:
        fail(key)
if os.environ["POSTGRES_PASSWORD"] == os.environ["EVENTHUB_DB_PASSWORD"]:
    fail("EVENTHUB_DB_PASSWORD (отдельный пароль приложения)")
ports = [os.getenv(key, default) for key, default in
         (("PROD_WEB_PORT", "3280"), ("PROD_API_PORT", "8280"))]
if any(not re.fullmatch(r"[1-9][0-9]{0,4}", p) or int(p) > 65535 for p in ports) or ports[0] == ports[1]:
    fail("PROD_WEB_PORT / PROD_API_PORT")

project = os.getenv("EVENTHUB_PROD_PROJECT", "eventhub-prod")
if not re.fullmatch(r"eventhub-prod(?:-[a-z0-9-]+)?", project):
    fail("EVENTHUB_PROD_PROJECT")
compose = ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.prod.yaml"]
subprocess.run([*compose, "config", "--quiet"], check=True)
subprocess.run([*compose, "build", "init", "web"], check=True)
subprocess.run([*compose, "up", "--pull", "missing", "--no-build", "-d", "--wait", "--wait-timeout", "150"], check=True)
for attempt in range(10):
    probe = subprocess.run([*compose, "exec", "-T", "http", "wget", "-T", "3", "-qO", "/dev/null",
                            "http://127.0.0.1:8080/api/v1/events"])
    if probe.returncode == 0:
        break
    time.sleep(2)
else:
    sys.exit("HTTP API не ответил после запуска. Проверьте журналы http и api.")
print(f"EventHub: {web} (API: {api})")
