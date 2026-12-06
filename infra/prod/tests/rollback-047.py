"""Выделенный слот 5.1. Запускать только с локальным Docker."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import release_preflight as gate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--old", required=True, help="Локальный тег или ID исходного API 047")
    parser.add_argument("--candidate", required=True, help="Локальный тег или ID кандидата")
    images = parser.parse_args()
    project = "eventhub-prod-51-" + secrets.token_hex(8)
    env = {**os.environ, "SLOT_SECRET": secrets.token_hex(32)}
    for key in ("COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_ENV_FILES"):
        env.pop(key, None)

    def run(*cmd, timeout=60):
        return subprocess.check_output(cmd, env=env, text=True, timeout=timeout).strip()

    def compose(*args, timeout=60):
        return run("docker", "compose", "--env-file", "/dev/null", "-p", project, "-f",
                   str(HERE / "rollback-047.compose.yaml"), *args, timeout=timeout)

    endpoint = env.get("DOCKER_HOST") or run("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    if not endpoint.startswith("unix://") or (env.get("DOCKER_HOST") and env.get("DOCKER_CONTEXT")):
        raise RuntimeError("Нужен локальный Docker.")
    old, new = [run("docker", "image", "inspect", "--format", "{{.Id}}", "--", ref)
                for ref in (images.old, images.candidate)]
    if old == new:
        raise RuntimeError("Нужны разные образы.")
    env["SLOT_API"] = old
    print(project, old, new, flush=True)

    def switch(image):
        env["SLOT_API"] = image
        compose("up", "--pull", "never", "--no-build", "--no-deps", "-d", "api")
        actual = run("docker", "inspect", "--format", "{{.Image}}", compose("ps", "-q", "api"))
        if actual != image:
            raise RuntimeError("Запущен другой образ.")

    def phase(name):
        print("Этап: " + name, flush=True)
        print(compose("exec", "-T", "api", "php", "-d", "zend.assertions=1", "-d", "assert.exception=1",
                      "-d", "assert.active=1", "-d", "display_errors=stderr", "/probe.php", name, timeout=120), flush=True)

    def journal():
        return json.loads(compose("exec", "-T", "db", "psql", "-XAt", "-U", "eventhub", "-d", "eventhub",
                                  "-c", "SELECT json_object_agg(name,digest) FROM applied_migrations"))

    try:
        compose("up", "--pull", "never", "--no-build", "--wait", "db", "gateway", "mail")
        compose("exec", "-T", "db", "createuser", "-U", "postgres", "eventhub")
        compose("exec", "-T", "db", "createdb", "-U", "postgres", "-O", "eventhub", "eventhub")
        switch(old)
        compose("exec", "-T", "api", "php", "bin/prod-migrate.php")
        before = journal()
        if max(before) != "047_historical_payment_review.sql":
            raise RuntimeError("Исходная схема не 047.")
        phase("pending")
        db = compose("ps", "-q", "db")
        with tempfile.TemporaryDirectory() as work:
            gate._LOCK_ROOT = Path(work)
            with gate.guard(project):
                gate.check_update(project, db, old, new)
        switch(new)
        expected = json.loads(compose("exec", "-T", "api", "php", "-r",
            "$m=[];foreach(glob('migrations/*.sql') as $f)$m[basename($f)]=hash_file('sha256',$f);echo json_encode($m);"))
        additions = sorted(expected.keys() - before.keys())
        if (additions != ["048_confirmation_pending_stream_token.sql", "049_hold_accepted_paid_outcome.sql"]
                or any(expected.get(n) != d for n, d in before.items())):
            raise RuntimeError("Ожидался неизменённый предшественник 047 и миграции 048, 049.")
        compose("exec", "-T", "api", "php", "bin/prod-migrate.php")
        if journal() != expected:
            raise RuntimeError("Журнал после обновления не совпадает с файлами кандидата.")
        phase("settle")
        switch(old)
        if compose("ps", "-q", "db") != db or journal() != expected:
            raise RuntimeError("Откат приложения изменил базу.")
        phase("rollback")
        # После отката старый образ обслуживает уже расширенную БД.
        with tempfile.TemporaryDirectory() as work:
            gate._LOCK_ROOT = Path(work)
            with gate.guard(project):
                gate.check_update(project, db, old, new)
        if journal() != expected:
            raise RuntimeError("Повторная репетиция изменила исходный журнал.")
    finally:
        compose("down", "-v", "--timeout", "4")


if __name__ == "__main__":
    main()
