"""Проверка уведомлений в отдельном проекте без публикации портов."""
import json
import os
from pathlib import Path
import secrets
import subprocess
from concurrent.futures import ThreadPoolExecutor

root = Path(__file__).resolve().parents[3]
project = "eh-notify-" + secrets.token_hex(6)
recipient = "duty@example.invalid"
env = dict(os.environ, EVENTHUB_PROD_PROJECT=project, PAYMENT_REVIEW_EMAIL=recipient,
           EXERCISE_API=os.getenv("EXERCISE_API", "eventhub-prod-test-f5b4ccec3c-api:local"),
           EXERCISE_SECRET=secrets.token_hex(32))
compose = ["docker", "compose", "-p", project, "-f", "infra/prod/tests/incident.compose.yaml",
           "-f", "infra/prod/tests/payment-review.compose.yaml"]
cli = ["sh", "infra/prod/payment-review.sh"]


def run(args, *, expected=0, settings=env):
    p = subprocess.run(args, cwd=root, env=settings, stdout=subprocess.PIPE, text=True, timeout=100)
    if p.returncode != expected:
        raise RuntimeError(f"Ожидался код {expected}, получен {p.returncode}: {args[0]}")
    return p.stdout


def php(*args):
    return run([*compose, "exec", "-T", "payment-refunds", "php", "-d", "zend.assertions=1", *args])


def snapshot():
    state = json.loads(php("/exercise.php", "snapshot"))
    return state["Symfony"], state["шлюз"]


def messages():
    source = """
      const base = 'http://mail:8025/api/v1/';
      const list = await (await fetch(base+'messages')).json();
      const result = [];
      for (const {ID} of list.messages) {
        const m = await (await fetch(base+'message/'+ID)).json();
        result.push({to:m.To.map(t=>t.Address), text:m.Text});
      }
      console.log(JSON.stringify(result));
    """
    return json.loads(run([*compose, "exec", "-T", "gateway", "node", "--input-type=module", "-e", source]))


try:
    run([*compose, "up", "-d", "--pull", "never", "--wait", "--wait-timeout", "45",
         "db", "gateway", "payment-refunds"])
    php("bin/prod-migrate.php")
    assert json.loads(run([*cli, "list"])) == []
    facts = json.loads(php("/exercise.php", "stage"))
    before = snapshot()
    rows = json.loads(run([*cli, "list"]))
    assert sorted(r["kind"] for r in rows) == ["payment", "refund"]
    payment, refund = rows
    assert payment["operation"][:16] == facts["отозвана"]["hold_id"]
    assert all(len(r["operation"]) == 64 and int(r["operation"], 16) for r in rows)
    run([*cli, "notify"], settings=dict(env, PAYMENT_REVIEW_EMAIL=""))
    # Получатель настроен, но адрес SMTP ещё недоступен.
    failure = subprocess.run([*cli, "notify"], cwd=root, env=env, timeout=110)
    assert failure.returncode != 0
    run([*compose, "up", "-d", "--pull", "never", "--wait", "--wait-timeout", "45", "mail"])
    assert not messages()
    with ThreadPoolExecutor(max_workers=2) as workers:
        sends = [workers.submit(run, [*cli, "notify"]) for _ in range(2)]
        for send in sends:
            send.result()
    inbox = messages()
    assert len(inbox) == 2 and all(m["to"] == [recipient] for m in inbox)
    for r in rows:
        assert sum(r["operation"] in m["text"] and r["reason"] in m["text"] for m in inbox) == 1
    run([*cli, "notify"])
    assert messages() == inbox and snapshot() == before
    run([*compose, "up", "-d", "--no-deps", "--force-recreate", "payment-refunds"])
    run([*cli, "notify"])
    assert messages() == inbox and snapshot() == before
    # Только в созданной тестом БД моделируем наступление срока действующей контрольной брони.
    run([*compose, "exec", "-T", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "postgres",
         "-d", "exercise", "-c", """UPDATE paid_hold_requests SET reserved_at=reserved_at-interval '1 hour',
         expires_at=expires_at-interval '1 hour'
         WHERE withdrawal_requested_at IS NULL AND hold_id IN
         (SELECT hold_id FROM paid_payment_attempts WHERE gateway_payment_id IS NULL AND request_body IS NOT NULL)"""])
    expired, = [r for r in json.loads(run([*cli, "list"])) if r not in rows]
    assert expired["kind"] == "payment" and expired["operation"][:16] == facts["доступна сверке"]["hold_id"]
    assert expired["reason"] != payment["reason"]
    print("Две причины доставлены дежурному; истечение распознано отдельно. Повтор и пересоздание без дублей, деньги и места неизменны.")
finally:
    run([*compose, "down", "-v", "--timeout", "8"])
