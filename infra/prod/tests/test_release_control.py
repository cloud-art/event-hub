import copy
from contextlib import nullcontext
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import runpy
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import release_control as ctl
import release_workers


A, B = [[f"sha256:{x*64}" for x in pair] for pair in ("ab", "cd")]


class Model(ctl.Release):
    def __init__(self):
        super().__init__("eventhub-prod-unit", [])
        self.state = {"active":"blue", "slots":{"blue": A}, "pending":None}
        self.live = "blue"
        self.calls = []
        self.fail = None
        self.interrupt = None
        self.absent = False

    def record(self, name):
        self.calls.append(name)
        if self.interrupt == name:
            self.interrupt = None
            raise KeyboardInterrupt
        if self.fail == name:
            raise RuntimeError("отказ " + name)

    def save(self, s):
        self.state = copy.deepcopy(s)

    def log(self, *args):
        pass

    def slot(self):
        return self.live

    def identity(self, slot, pair):
        self.record("identity:" + slot)

    def route(self, target, previous_build=None, active_build=None):
        self.live = target
        self.record("route:" + target)

    def run(self, *args, **kwargs):
        if args[0] == "rm":
            self.absent = True
        self.record(args[0])
        return b"" if self.absent else b"container"

    def probe(self, slot, pair, expected=None, entry=False):
        self.record("probe:" + slot + (":entry" if entry else ""))
        return ["one", "Первое"]

    def build_id(self, slot):
        return slot

    def transfer(self, a, b):
        self.record("handoff:" + b[-1])

    def go(self, action="update", request=None):
        self.operate(copy.deepcopy(self.state), request, action, "db")


class ControlTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, EVENTHUB_RELEASE_RETAIN_SECONDS="1800")
        env.start()
        self.addCleanup(env.stop)
        mock = patch.object(ctl.release_preflight, "check_update")
        self.preflight = mock.start()
        self.addCleanup(mock.stop)
        self.m = Model()

    def test_bad_candidate_keeps_old_route(self):
        self.m.fail = "probe:green"
        with self.assertRaisesRegex(RuntimeError, "candidate-probe"):
            self.m.go(request=B)
        self.assertEqual(self.m.live, "blue")
        self.assertIsNone(self.m.state["pending"])
        self.assertFalse(any(c.startswith("handoff") for c in self.m.calls))

    def test_interruption_after_reload(self):
        self.m.interrupt = "route:green"
        with self.assertRaises(KeyboardInterrupt):
            self.m.go(request=B)
        self.assertEqual(self.m.state["pending"]["phase"], "switch")
        self.m.go("resume")
        self.assertEqual(self.m.state["active"], "green")
        self.assertEqual(self.m.calls.count("route:green"), 1)
        self.preflight.assert_called_once()

    def test_rollback_without_restore(self):
        self.m.go(request=B)
        self.m.calls.clear()
        self.m.go("rollback")
        self.assertEqual(self.m.state["active"], "blue")
        self.assertIn("handoff:a", self.m.calls)
        self.assertNotIn("run", self.m.calls)
        self.preflight.assert_called_once()

    def test_retry_rejected_rollback(self):
        self.m.go(request=B)
        with patch.object(self.m, "transfer", side_effect=[release_workers.PendingConfirmation("ожидает письмо"),None]), \
             self.assertRaisesRegex(RuntimeError, "прежний маршрут"):
            self.m.go("rollback")
        self.assertEqual(self.m.live, "green")
        self.m.go("rollback")
        self.assertEqual(self.m.state["active"], "blue")

    def test_missing_worker_during_handoff(self):
        self.m.interrupt = "handoff:c"
        with self.assertRaises(KeyboardInterrupt):
            self.m.go(request=B)
        shared = {"db", "entry", "sync"}
        ctl.existing_state(self.m.state, shared, {"db", "entry"})
        # Квитанцию отсутствующего sync проверяет только handoff, не оркестратор.
        self.m.go("resume")
        self.assertEqual(self.m.calls.count("handoff:c"), 2)
        with self.assertRaises(RuntimeError):
            ctl.existing_state(self.m.state, shared, {"db", "entry"})

    def test_missing_state_or_route_mismatch(self):
        with self.assertRaisesRegex(RuntimeError, "bootstrap"):
            ctl.existing_state(None, set(), set())
        self.m.live = "green"
        with self.assertRaisesRegex(RuntimeError, "расходятся"):
            self.m.go(request=B)
        self.assertEqual(self.m.calls, [])

    def run_start(self, running=False):
        project = "eventhub-prod-unit"
        env = dict(EVENTHUB_PROD_PROJECT=project, ACCOUNT_WEB_ORIGIN="https://web.test",
                   ACCOUNT_API_ORIGIN="https://api.test", GATEWAY_PUBLIC_ORIGIN="https://pay.test",
                   GATEWAY_URL="http://gateway", BITRIX_EXPORT_URL="http://export/events", BITRIX_STATUS_TOKEN="t",
                   UNLEASH_FEATURES_URL="http://flags/features", UNLEASH_CLIENT_TOKEN="t", GATEWAY_SHOP_ID="s",
                   GATEWAY_SECRET="t", REGISTRATION_EMPLOYEE_DOMAINS="staff.test", SMTP_URL="smtp://relay",
                   MAIL_FROM="test@example.test", POSTGRES_PASSWORD="a"*20, EVENTHUB_DB_PASSWORD="b"*20)

        def read(args, **kw):
            if "config" in args:
                return "db\nentry\napi\nweb"
            if "ps" in args:
                if running:
                    services = ["db", "entry", "api", "http", "web"]
                    if "--no-trunc" in args:
                        return "\n".join(f"{i:064x} {s}" for i, s in enumerate(services, 1))
                    return "\n".join(services)
                return ""
            if "volume" in args and "ls" in args:
                return project + "_pgdata"
            if "volume" in args and "inspect" in args:
                return " ".join((project, "pgdata", "slots-v1", "empty", *A))
            self.fail(str(args))

        with patch.dict(os.environ, env, clear=True), patch.object(ctl.release_preflight, "guard", return_value=nullcontext()), \
             patch("subprocess.check_output", side_effect=read), patch("subprocess.run") as shell, \
             patch.object(ctl.Release, "load", return_value=self.m.state if running else None), \
             patch.object(ctl.Release, "operate") as operate, patch.object(ctl.Release, "run") as compose, \
             patch.object(ctl.Release, "write_route") as route:
            shell.return_value.returncode = 0
            if running:
                runpy.run_path(str(Path(ctl.__file__).with_name("start.py")))
                operate.assert_called_once_with(self.m.state, None, "update", f"{1:064x}")
                return
            with self.assertRaisesRegex(SystemExit, "bootstrap запрещён"):
                runpy.run_path(str(Path(ctl.__file__).with_name("start.py")))
            compose.assert_called_once_with("up", "--no-deps", "-d", "--wait", "db", timeout=150)
            route.assert_not_called()
            self.assertFalse(any("up" in c.args[0] for c in shell.call_args_list))

    def test_down_and_lost_state_never_publishes_bootstrap(self):
        self.run_start()

    def test_running_project_reaches_release_controller(self):
        self.run_start(running=True)

    def test_worker_missing_without_receipt(self):
        with tempfile.TemporaryDirectory() as root, \
             patch.dict(ctl.release_preflight._held, {self.m.project:(os.getpid(), Path(root))}), \
             patch.object(release_workers, "_inspect", return_value=None), \
             patch.object(release_workers, "_run") as docker:
            # Проверка Compose 2.2 выполняется до инвентаризации, модель совпадает со штатной.
            docker.return_value = json.dumps({"name":self.m.project, "services":{
                name:dict(image=B[0], command=cmd, restart="unless-stopped")
                for name,cmd in release_workers._COMMANDS.items()}})
            with self.assertRaisesRegex(RuntimeError, "Неизвестный владелец"):
                release_workers.handoff(self.m.project, [], A[0], B[0])
            self.assertFalse(any("up" in c.args for c in docker.call_args_list))

    def test_post_switch_failure_retains_failed_slot(self):
        self.m.fail = "probe:green:entry"
        with self.assertRaisesRegex(RuntimeError, "прежний маршрут"):
            self.m.go(request=B)
        self.assertEqual(self.m.live, "blue")
        self.assertEqual(self.m.state["previous"], "green")
        with self.assertRaisesRegex(RuntimeError, "сохранён"):
            self.m.go(request=B)
        with self.assertRaisesRegex(RuntimeError, "Период"):
            self.m.go("cleanup")

    def test_cleanup_resumes_after_removal(self):
        self.m.go(request=B)
        self.m.state["retain_until"] = 1
        self.m.interrupt = "rm"
        with self.assertRaises(KeyboardInterrupt):
            self.m.go("cleanup")
        self.assertTrue(self.m.state["pending"]["detached"])
        self.m.go("resume")
        self.assertIsNone(self.m.state["previous"])
        self.assertEqual(self.m.calls.count("rm"), 1)
        self.assertEqual(self.m.live, "green")

    def test_drain_blocks_recycling(self):
        self.m.go(request=B)
        self.m.state["retain_until"] = 1
        with patch.object(self.m, "drained", side_effect=RuntimeError("drain")):
            with self.assertRaisesRegex(RuntimeError, "drain"):
                self.m.go("cleanup")
        self.assertNotIn("rm", self.m.calls)

    def test_route_config_constrains_next_data(self):
        c, generation = ctl.route_config("green", "A-B")
        self.assertIn(b"default web-green:3000", c)
        self.assertIn(b"~^/_next/data/A-B/ web:3000;", c)
        self.assertNotEqual(generation, ctl.route_config("green")[1])
        with self.assertRaises(RuntimeError):
            ctl.route_config("blue", "bad;name")


if __name__ == "__main__":
    unittest.main()
