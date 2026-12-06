"""Выделенный слот: python3 release-preflight-docker.py OLD_API_ID PG_ID [NEW_API_ID]."""
import json
import re
import secrets
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import release_preflight as gate


def main(old, pg, image=None):
    if not all(re.fullmatch(gate._ID, value) for value in (old, pg, *([image] if image is not None else []))):
        raise ValueError("Нужны полные локальные ID образов.")
    project = "eventhub-prod-probe-" + secrets.token_hex(12)
    print("Одноразовый проект:", project, flush=True)
    with tempfile.TemporaryDirectory() as work, ExitStack() as cleanup:
        # Источник тоже одноразовый: внешних сетей, портов и подключаемых томов нет.
        db = gate._docker("создание источника проверки", "create", "--network", "none", "--pull=never",
                          "--label", "com.docker.compose.project="+project, "--label",
                          "com.docker.compose.service=db", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
                          pg).decode().strip()
        cleanup.callback(gate._docker, "очистка источника", "rm", "-fv", db)
        gate._docker("старт источника", "start", db)
        gate._docker("готовность источника", "exec", db, "timeout", "45", "sh", "-ec",
                     "until pg_isready -qh 127.0.0.1; do sleep 1; done", timeout=50)
        gate._docker("роль", "exec", db, "createuser", "-U", "postgres", "eventhub")
        gate._docker("база", "exec", db, "createdb", "-U", "postgres", "-O", "eventhub", "eventhub")
        gate._docker("исходная схема", "run", "--rm", "--pull=never", "--network", "container:"+db,
                     "-e", "DB_DSN=pgsql:host=127.0.0.1;dbname=eventhub", "-e", "DB_USER=eventhub",
                     "-e", "DB_PASSWORD=unused", old, "php", "bin/prod-migrate.php")
        q = ["exec", db, "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "eventhub", "-d", "eventhub", "-c"]
        marker = secrets.token_hex(16)+"@example.invalid"
        gate._docker("исходная контрольная запись", *q,
                     f"INSERT INTO accounts(email,password_hash) VALUES ('{marker}','unused')")
        journal_query = "SELECT json_object_agg(name,digest ORDER BY name) FROM applied_migrations"
        before = gate._docker("исходный журнал", *q, journal_query)
        if image is None:
            tag = project + ":candidate"
            candidate = gate._docker("контейнер кандидата", "create", "--network", "none", "--pull=never",
                                     old).decode().strip()
            cleanup.callback(gate._docker, "очистка заготовки", "rm", "-v", candidate)
            migration = Path(work)/"999_release_probe.sql"
            migration.write_text("ALTER TABLE accounts ADD COLUMN release_probe text;\n")
            gate._docker("миграция кандидата", "cp", str(migration), candidate+":/app/migrations/"+migration.name)
            image = gate._docker("образ кандидата", "commit", candidate, tag).decode().strip()
            cleanup.callback(gate._docker, "очистка образа проверки", "image", "rm", tag)
        # Каталог доказательств и lock этой уникальной проверки удалятся с work.
        gate._LOCK_ROOT = Path(work)
        with gate.guard(project):
            backup = gate.check_update(project, db, old, image)
            if not backup.is_file():
                raise RuntimeError("Архив не сохранён.")
            with backup.open("rb") as dump:
                data = gate._docker("контрольная запись в архиве", "exec", "-i", db, "pg_restore",
                                    "--data-only", "--table=accounts", "--file=-", stdin=dump)
            if marker.encode() not in data:
                raise RuntimeError("В архиве отсутствует исходная запись.")
        counts = gate._docker("неизменность источника", *q,
                              "SELECT json_build_array((SELECT count(*) FROM accounts), "
                              f"(SELECT count(*) FROM accounts WHERE email='{marker}'), "
                              "(SELECT count(*) FROM applied_migrations WHERE name='999_release_probe.sql'), "
                              "(SELECT count(*) FROM information_schema.columns WHERE table_name='accounts' "
                              "AND column_name='release_probe'))")
        if json.loads(counts) != [1, 1, 0, 0] or gate._docker("исходный журнал после проверки", *q, journal_query) != before:
            raise RuntimeError("Проверка изменила исходную БД.")
        print("Архив восстановлен, миграция и обе версии проверены на копии. Источник не изменён.")


if __name__ == "__main__":
    main(*sys.argv[1:])
