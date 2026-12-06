import hashlib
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
MIGRATIONS = Path(__file__).resolve().parents[3] / "apps/api/migrations"
TABLES = ({"registration_confirmations": "ACCESS EXCLUSIVE"}, {"registration_groups": "SHARE ROW EXCLUSIVE"},
          {"registrations": "SHARE ROW EXCLUSIVE"}, {"paid_payment_attempts": "ACCESS EXCLUSIVE", "paid_hold_requests": "ACCESS SHARE"},
          {"payment_refunds": "SHARE ROW EXCLUSIVE"}, {"registration_confirmations": "ACCESS EXCLUSIVE"},
          {"paid_hold_requests": "ACCESS EXCLUSIVE"})


def release_files():
    files = {}
    for path in sorted(MIGRATIONS.glob("*.sql")):
        if path.name[:3] <= "049":
            sql = path.read_bytes()
            files[path.name] = {"sql": sql.decode(), "digest": hashlib.sha256(sql).hexdigest()}
    return files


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
        self.assertEqual(gate._expansion(journal, new("ALTER TABLE public.accounts ADD COLUMN note text;")),
                         {"accounts": "ACCESS EXCLUSIVE"})
        for files in [{}, {"001.sql": {"digest": "b"}}, new("DROP TABLE accounts;"),
                      new("ALTER TABLE accounts ADD COLUMN note text NOT NULL;"),
                      new("ALTER TABLE accounts ADD COLUMN note text; DELETE FROM accounts;")]:
            with self.subTest(files=files), self.assertRaises(RuntimeError):
                gate._expansion(journal, files)

    def test_exact_release_transitions(self):
        files = release_files()
        names = list(files)
        self.assertEqual(names[-1], "049_hold_accepted_paid_outcome.sql")
        for start in range(33, len(names)+1):
            journal = {n: files[n]["digest"] for n in names[:start]}
            for end in range(start, len(names)+1):
                with self.subTest(start=start, end=end):
                    self.assertEqual(gate._expansion(journal, {n: files[n] for n in names[:end]}),
                                     {t: mode for group in TABLES[start-33:end-33] for t, mode in group.items()})

    def test_reject_modified_release(self):
        files = release_files()
        names = list(files)
        journal = {n: files[n]["digest"] for n in names[:33]}
        for i in (0, *range(32, len(names))):
            n = names[i]
            remaining = {k: v for k, v in files.items() if k != n}
            with self.subTest(missing=n), self.assertRaises(RuntimeError):
                # Отсутствие последнего звена само по себе образует допустимый префикс.
                gate._expansion({k: v for k, v in journal.items() if k != n},
                                {**remaining, **({"049.sql": BASE["001.sql"]} if n == names[-1] else {})})
            changed = {**files, n: {"sql": "ALTER TABLE accounts ADD COLUMN note text;", "digest": "0"*64}}
            with self.subTest(changed=n), self.assertRaises(RuntimeError):
                gate._expansion({k: changed[k]["digest"] for k in journal}, changed)
            if i >= 33:
                with self.subTest(forged=n), self.assertRaises(RuntimeError):
                    gate._expansion(journal, {**files, n: {**changed[n], "digest": files[n]["digest"]}})

    def simulate(self, failure=None, table=None, reviewed=False, blocked=b"55P03", late=False,
                 incomplete=None, predecessor="033", target="049", migrated=None, live_reply=None,
                 altered=None):
        calls = []
        candidate = {n: v for n, v in release_files().items() if n[:3] <= target} if reviewed else BASE
        if altered:
            candidate[altered] = {"digest": "0"*64, "sql": ""}
        old = {n: v for n, v in candidate.items() if not reviewed or n[:3] <= predecessor}
        def docker(stage, *args, **kw):
            calls.append((stage, args))
            if stage == failure:
                raise RuntimeError(stage)
            if stage.startswith("платная группа:"):
                return b"" if (stage, OLD in args) == incomplete else b"ok"
            files = candidate
            if table and not reviewed:
                files = {**old, "002.sql": {"sql":"ALTER TABLE accounts ADD COLUMN note text;", "digest":"b"}}
            applied = {n: v for n, v in candidate.items() if n[:3] <= migrated} if migrated else old
            journal = {n: v["digest"] for n, v in
                       (files if stage == "проверка применённых миграций" else applied).items()}
            if stage == "проверка отказа при долгой блокировке":
                return blocked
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
                "миграции кандидата": json.dumps(files).encode(), "миграции действующей версии": json.dumps(old).encode(),
                "наблюдение блокировки копии": b"42", "блокировки рабочей таблицы": live_reply if live_reply is not None else (b"t" if table else b"f")
            }.get(stage, b"")
        with gate.guard(PROJECT), patch.object(gate, "_docker", side_effect=docker), patch.object(gate, "_capacity"):
            if failure or table or late or incomplete or altered or blocked != b"55P03" or live_reply not in (None, b"f"):
                archive_dir = self.root / ("release-"+PROJECT)
                before = set(archive_dir.iterdir())
                with self.assertRaises(RuntimeError):
                    gate.check_update(PROJECT, DB, OLD, NEW)
                self.assertEqual(set(archive_dir.iterdir()), before)
            else:
                dump = gate.check_update(PROJECT, DB, OLD, NEW)
                self.assertEqual(dump.stat().st_mode & 0o777, 0o600)
        # Единственные рабочие команды - чтение, рабочий контейнер не передан приложениям.
        for stage, args in calls:
            if DB in args:
                self.assertIn(stage, {"источник архива","размер БД","место Docker","pg_dump рабочей БД",
                                     "блокировки рабочей таблицы"})
        return calls

    def test_paid_group_rehearsal(self):
        calls = self.simulate(reviewed=True)
        probes = [(s, a) for s, a in calls if s.startswith("платная группа:")]
        self.assertEqual([(s, OLD in a) for s, a in probes], [
            ("платная группа: reserve", True), ("платная группа: confirm", False),
            ("платная группа: reserve", False), ("платная группа: confirm", True)])
        fixtures = []
        for stage, args in probes:
            self.assertIn("container:clone", args)
            self.assertIn(gate._PAID_PROBE, args)
            self.assertIn("PROBE_OP="+stage.split()[-1], args)
            fixtures.append(tuple(v for v in args if v.startswith(("PROBE_EVENT=", "PROBE_PAYMENT="))))
        self.assertEqual(fixtures[0], fixtures[1])
        self.assertEqual(fixtures[2], fixtures[3])
        for first, second in zip(fixtures[0], fixtures[2], strict=True):
            self.assertNotEqual(first, second)

    def test_paid_group_failure_blocks_release(self):
        for old in (True, False):
            for op in ("reserve", "confirm"):
                stage = "платная группа: "+op
                with self.subTest(old=old, op=op):
                    calls = self.simulate(reviewed=True, incomplete=(stage, old))
                    self.assertEqual(calls[-2][0], stage)
                    self.assertEqual(calls[-1][0], "очистка восстановленной копии")

    def test_reviewed_lock_probes(self):
        calls = self.simulate(reviewed=True, table=True)
        locks = [a[-1] for s, a in calls if s == "удержание блокировки только на копии"]
        tables = ["registration_confirmations", "registration_groups", "registrations",
                  "paid_payment_attempts", "paid_hold_requests", "payment_refunds"]
        self.assertEqual(len(locks), len(tables))
        live_sql = calls[-1][1][-1]
        self.assertIn("locktype='relation'", live_sql)
        self.assertNotIn("granted", live_sql)
        self.assertIn("pid IS DISTINCT FROM pg_backend_pid()", live_sql)
        for table, lock in zip(tables, locks):
            fk_or_trigger = table in ("registration_groups", "registrations", "payment_refunds")
            self.assertIn(f"LOCK public.{table} IN {'ROW EXCLUSIVE' if fk_or_trigger else 'ACCESS SHARE'} MODE", lock)
            compatible = " AND mode NOT IN ('AccessShareLock', 'RowShareLock')" if fk_or_trigger else ""
            self.assertIn(f"(relation='public.{table}'::regclass{compatible})", live_sql)
            self.assertEqual(calls[-1][1][-1].count(f"'public.{table}'::regclass"), 1)
        probes = [a for s, a in calls if s == "проверка отказа при долгой блокировке"]
        self.assertEqual(len(probes), len(tables))
        self.assertTrue(all("PGOPTIONS="+gate.LIVE_PGOPTIONS in a for a in probes))
        self.assertEqual([OLD in a for s, a in calls if s.startswith("запись/чтение")],
                         [True, False, False, True])
        calls = self.simulate(reviewed=True, blocked=b"57014")
        self.assertNotIn("миграция восстановленной базы", [s for s, _ in calls])
        with patch.object(gate.time, "monotonic", side_effect=[10, 16]):
            calls = self.simulate(reviewed=True, late=True)
        self.assertNotIn("миграция восстановленной базы", [s for s, _ in calls])

    def test_047_to_048_rehearsal(self):
        calls = self.simulate(reviewed=True, predecessor="047", target="048")
        locks = [a[-1] for s, a in calls if s == "удержание блокировки только на копии"]
        self.assertEqual(len(locks), 1)
        self.assertIn("LOCK public.registration_confirmations IN ACCESS SHARE MODE", locks[0])
        self.assertEqual([(s, OLD in a) for s, a in calls if s.startswith("платная группа:")], [
            ("платная группа: reserve", True), ("платная группа: confirm", False),
            ("платная группа: reserve", False), ("платная группа: confirm", True)])

    def test_function_read_only_conflicts_with_access_exclusive(self):
        calls = self.simulate(reviewed=True, predecessor="039", target="046", table=True)
        sql = calls[-1][1][-1]
        self.assertIn("(relation='public.paid_hold_requests'::regclass AND mode NOT IN "
                      "('AccessShareLock', 'RowShareLock', 'RowExclusiveLock', 'ShareUpdateExclusiveLock', "
                      "'ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock'))", sql)
        self.assertIn("(relation='public.paid_payment_attempts'::regclass)", sql)

    def test_rollback_with_already_applied_schema(self):
        for old in ("033", "047", "048"):
            with self.subTest(old=old):
                calls = self.simulate(reviewed=True, predecessor=old, migrated="049")
                self.assertEqual([(s, OLD in a) for s, a in calls if s.startswith("платная группа:")], [
                    ("платная группа: reserve", True), ("платная группа: confirm", False),
                    ("платная группа: reserve", False), ("платная группа: confirm", True)])
                self.assertFalse(any("блокировк" in s for s, _ in calls))
        self.simulate(reviewed=True, predecessor="048", migrated="049", incomplete=("платная группа: confirm", True))
        calls = self.simulate(reviewed=True, predecessor="048", migrated="049", altered="049_hold_accepted_paid_outcome.sql")
        self.assertNotIn("миграция восстановленной базы", [s for s, _ in calls])

    def test_unknown_lock_result_denies_release(self):
        self.simulate(reviewed=True, predecessor="048", live_reply=b"")

    def test_backup_restore_cross_version(self):
        calls = self.simulate()
        self.assertFalse(any(s.startswith("платная группа:") for s, _ in calls))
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
        self.assertFalse(any(s.startswith("платная группа:") for s, _ in calls))
        self.assertIn("проверка отказа при долгой блокировке", [s for s,_ in calls])
        self.assertEqual(calls[-1][0], "блокировки рабочей таблицы")


if __name__ == "__main__":
    unittest.main()
