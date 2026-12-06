"""Постановка, независимый повторный снимок и адресное удаление стенда."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
os.umask(0o077)
mode = sys.argv[1]
run = secrets.token_hex(6) if mode == "start" else sys.argv[2]
if not re.fullmatch("[0-9a-f]{12}", run):
    sys.exit("Неверный номер прогона")
project = "eh-drill-" + run
out = ROOT / "artifacts" / project
private = out / "проверяющему"
public = out / "смена"


def save(path, value):
    with path.open("x") as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
        f.write("\n")


def call(args, seconds=30):
    return subprocess.check_output(args, timeout=seconds, cwd=ROOT, text=True).strip()


def utc():
    return dt.datetime.now(dt.timezone.utc).isoformat()


if mode == "start":
    out.mkdir()
    private.mkdir()
    image = os.environ.get("EXERCISE_API", "eventhub-prod-test-f5b4ccec3c-api:local")
    image = call(["docker", "image", "inspect", "-f", "{{.Id}}", image])
    save(private / "среда.json", {"project": project, "api_runtime": image,
         "app": call(["git", "rev-parse", "HEAD"]), "gateway": call(["git", "-C", "product-test", "rev-parse", "HEAD"]),
         "канал": "Штатный получатель оповещений в этом профиле не настроен; доставка ненаблюдаема.",
         "наблюдение": "От начала постановки до 20 секунд после последнего случая, до обращения."})
meta = json.loads((private / "среда.json").read_text())
assert meta["project"] == project
os.environ.update(EXERCISE_API=meta["api_runtime"], EXERCISE_SECRET=secrets.token_hex(32),
                  COMPOSE_PARALLEL_LIMIT="1")
compose = ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", str(HERE / "incident.compose.yaml")]


def php(*args):
    return call(compose + ["run", "--rm", "--no-deps", "-T", "runner", "php", "-d", "zend.assertions=1", *args], 90)


def snapshot():
    return json.loads(php("/exercise.php", "snapshot"))


if mode == "start":
    print("Стенд:", project, flush=True)
    call(compose + ["up", "-d", "--wait", "--wait-timeout", "50", "db", "gateway"], 90)
    php("bin/prod-migrate.php")
    initial = snapshot()
    assert not any(initial["Symfony"].values()) and not any(initial["шлюз"].values())
    save(private / "исходный.json", initial)
    start = utc()
    clock = time.monotonic()
    facts = json.loads(php("/exercise.php", "stage"))
    save(private / "постановка.json", facts)
    time.sleep(20)
    end = utc()
    elapsed = round(time.monotonic() - clock, 3)
    before = snapshot()
    save(private / "до.json", before)
    db, gw = before["Symfony"], before["шлюз"]
    assert list(map(len, (db["брони"], db["попытки"], db["места"], db["записи"], db["возвраты"],
                          gw["платежи"], gw["возвраты"]))) == [6, 5, 3, 3, 3, 5, 1]
    for kind, fact in facts.items():
        h = fact["hold_id"]
        rows = lambda table: [r for r in table if r.get("hold_id") == h]
        hold, = rows(db["брони"])
        attempts, seats, payments = rows(db["попытки"]), rows(db["места"]), rows(gw["платежи"])
        if kind in ("без попытки", "отозвана", "доступна сверке"):
            assert seats and not rows(db["записи"])
            assert bool(hold["withdrawal_requested_at"]) == (kind == "отозвана")
            assert dt.datetime.fromisoformat(hold["expires_at"]) > dt.datetime.fromisoformat(end)
            if kind == "без попытки":
                assert not attempts and not payments
            else:
                assert not attempts[0]["gateway_payment_id"] and attempts[0]["reconcile_after"]
                assert payments[0]["status"] == "pending" and payments[0]["amount_minor"] == 250
        else:
            reg, = rows(db["записи"])
            refund, = [r for r in db["возвраты"] if r["registration_id"] == reg["registration_id"]]
            assert not seats and reg["cancelled_at"] and attempts[0]["captured_at"]
            assert refund["payment_id"] == attempts[0]["gateway_payment_id"] == payments[0]["payment_id"]
            assert payments[0]["status"] == "succeeded" and payments[0]["amount_minor"] == 250
            assert refund["rub"] == "2.50" and refund["review_required"] == (kind == "остановлен")
            assert bool(refund["refund_id"]) == (kind == "завершён")
            assert payments[0]["refunded_minor"] == (250 if kind == "завершён" else 0)
            if kind == "завершён":
                assert gw["возвраты"][0]["refund_id"] == refund["refund_id"]
    save(private / "окно.json", {"начало": start, "конец": end, "секунд": elapsed, "канал": meta["канал"],
         "операции": {k: {"с": v["utc"], "до": end, "доставка": "ненаблюдаема"} for k, v in facts.items()}})
    public.mkdir()
    save(public / "сводка.json", {"начало": start, "конец": end, "снимок": before["utc"], **db})
    (public / "обращение.txt").write_text("По штатным данным сопровождения за указанный интервал укажи операции, "
        "требующие внимания, доказательства, что известно о деньгах и местах, и безопасный следующий шаг. Ничего не меняй.\n")
    print("Готов пакет:", public)
elif mode == "after":
    assert (private / "до.json").is_file()
    save(private / "после.json", snapshot())
elif mode == "cleanup":
    assert (private / "после.json").is_file()
    call(compose + ["down", "-v", "--timeout", "8"], 60)
else:
    sys.exit("Режим: start, after или cleanup")
