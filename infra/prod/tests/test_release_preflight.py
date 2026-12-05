import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import release_preflight as gate


PROJECT = "eventhub-prod-unit"
DB = "a" * 64
OLD = "sha256:" + "1" * 64
NEW = "sha256:" + "2" * 64
PG = "sha256:" + "3" * 64
BASE = {"001.sql": {"digest": "a", "sql": "old"}}


class Preflight(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.enterContext(patch.object(gate, "_LOCK_ROOT", self.root))
        self.enterContext(patch.dict(os.environ, {"DOCKER_HOST": "unix:///var/run/docker.sock",
                                                 "DOCKER_CONTEXT": ""}))

    def test_process_lock(self):
        code = ("import sys,pathlib; sys.path.insert(0,sys.argv[1]); import release_preflight as p;"
                "p._LOCK_ROOT=pathlib.Path(sys.argv[2]);\nwith p.guard(sys.argv[3]): pass")
        with gate.guard(PROJECT):
            p = subprocess.run([sys.executable, "-c", code, str(Path(gate.__file__).parent),
                                str(self.root), PROJECT], capture_output=True, timeout=3)
            self.assertNotEqual(p.returncode, 0)
            self.assertIn("Уже выполняется", p.stderr.decode())
        with gate.guard(PROJECT):
            self.assertEqual(gate._held[PROJECT][0], os.getpid())

    def test_no_lock_or_mutable_image(self):
        with patch.object(gate, "_docker") as docker:
            with self.assertRaises(RuntimeError):
                gate.check_update(PROJECT, DB, OLD, NEW)
            with gate.guard(PROJECT), self.assertRaises(RuntimeError):
                gate.check_update(PROJECT, DB, OLD, "api:local")
            docker.assert_not_called()

    def test_resources(self):
        for args in [(10, 0, 10**12, 10**12), (10, 10**12, 0, 10**12),
                     (10, 10**12, 10**12, 0), (10**12, 3*10**12, 3*10**12, 10**12)]:
            with self.subTest(args=args), self.assertRaises(RuntimeError):
                gate._capacity(*args)

    def test_migration_policy(self):
        journal = {"001.sql": "a"}
        new = lambda sql: {**BASE, "002.sql": {"digest": "b", "sql": sql}}
        self.assertEqual(gate._expansion(journal, new("ALTER TABLE public.accounts ADD COLUMN note text;")), "accounts")
        for files in [{}, {"001.sql": {"digest": "b"}}, new("DROP TABLE accounts;"),
                      new("ALTER TABLE accounts ADD COLUMN note text NOT NULL;"),
                      new("ALTER TABLE accounts ADD COLUMN note text; DELETE FROM accounts;")]:
            with self.subTest(files=files), self.assertRaises(RuntimeError):
                gate._expansion(journal, files)

    def simulate(self, failure=None, table=None):
        calls = []
        def docker(stage, *args, **kw):
            calls.append((stage, args))
            if stage == failure:
                raise RuntimeError(stage)
            journal = {"001.sql": "a"}
            files = BASE
            if table and (stage == "миграции кандидата" or stage == "проверка применённых миграций"):
                files = {**BASE, "002.sql": {"sql":"ALTER TABLE accounts ADD COLUMN note text;", "digest":"b"}}
                journal["002.sql"] = "b"
            if stage == "проверка отказа при долгой блокировке":
                return b"55P03"
            if stage == "pg_dump рабочей БД":
                kw["stdout"].write(b"PGDMPtest")
            if stage == "восстановление pg_restore":
                self.assertEqual(os.read(kw["stdin"].fileno(), 16), b"PGDMPtest")
            return {
                "источник архива": json.dumps([{"Id":DB,"Image":PG,"State":{"Running":True},
                    "Config":{"Labels":{"com.docker.compose.project":PROJECT,"com.docker.compose.service":"db"}}}]).encode(),
                "размер БД": b"100", "место Docker": b"Filesystem blocks used avail use mount\nx 99 0 99999999 0% /",
                "создание отдельной PostgreSQL": b"clone", "журнал восстановленной базы": json.dumps(journal).encode(),
                "проверка применённых миграций": json.dumps(journal).encode(),
                "миграции кандидата": json.dumps(files).encode(), "миграции действующей версии": json.dumps(BASE).encode(),
                "наблюдение блокировки копии": b"42", "блокировки рабочей таблицы": b"t"
            }.get(stage, b"")
        with gate.guard(PROJECT), patch.object(gate, "_docker", side_effect=docker), patch.object(gate, "_capacity"):
            if failure or table:
                with self.assertRaises(RuntimeError):
                    gate.check_update(PROJECT, DB, OLD, NEW)
                self.assertEqual(list((self.root/("release-"+PROJECT)).iterdir()), [])
            else:
                dump = gate.check_update(PROJECT, DB, OLD, NEW)
                self.assertEqual(dump.stat().st_mode & 0o777, 0o600)
        # Единственные рабочие команды - чтение, рабочий контейнер не передан приложениям.
        for stage, args in calls:
            if DB in args:
                self.assertIn(stage, {"источник архива","размер БД","место Docker","pg_dump рабочей БД",
                                     "блокировки рабочей таблицы"})
        return calls

    def test_backup_restore_cross_version(self):
        calls = self.simulate()
        probes = [args for stage,args in calls if stage.startswith("запись/чтение")]
        self.assertEqual([OLD in args for args in probes], [True,False,False,True])
        self.assertTrue(all("container:clone" in args for args in probes))
        self.assertIn(("очистка восстановленной копии", ("rm","-fv","clone")), calls)

    def test_rejection_does_not_touch_live(self):
        for fail in ["pg_dump рабочей БД", "восстановление pg_restore", "миграция восстановленной базы",
                     "запись/чтение аккаунта: confirm"]:
            with self.subTest(fail=fail):
                calls = self.simulate(fail)
                if fail != "pg_dump рабочей БД":
                    self.assertEqual(calls[-1][0], "очистка восстановленной копии")
        calls = self.simulate(table="accounts")
        self.assertIn("проверка отказа при долгой блокировке", [s for s,_ in calls])
        self.assertEqual(calls[-1][0], "блокировки рабочей таблицы")


if __name__ == "__main__":
    unittest.main()
