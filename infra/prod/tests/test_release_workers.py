import fcntl
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import release_workers as w

OLD, NEW = ["sha256:"+c*64 for c in "ab"]
CID = "1"*64
PROJECT = "eventhub-prod-workers-test"
HELPER = Path(__file__).resolve().parents[3]/"apps/api/bin/worker-boundary.php"


def info(image=OLD, status="running", policy="unless-stopped"):
    return {"Id": CID, "Image":image, "State":{"Status":status, "ExitCode":73,"OOMKilled":False},
            "HostConfig":{"RestartPolicy":{"Name":policy}}}


class Workers(unittest.TestCase):
    def test_pending_confirmation_gate(self):
        stopped = info(NEW, status="exited", policy="no")
        for answer in (b"f\n", b"", RuntimeError("БД недоступна")):
            with self.subTest(answer=answer), patch.object(w, "_supports_pending", side_effect=[False,True]), \
                 patch.object(w, "_run", side_effect=[answer,b"",b""]) as run, self.assertRaises(RuntimeError):
                w._allow_confirmations(["compose"], {}, OLD, stopped)
            self.assertEqual([c.args[:2] for c in run.call_args_list],
                             [("compose","exec"), ("docker","start"), ("docker","update")])
        with patch.object(w, "_supports_pending", return_value=False), patch.object(w, "_run", return_value=b"t\n") as run:
            w._allow_confirmations(["compose"], {}, OLD, stopped)
            self.assertEqual(run.call_count, 1)

    def test_previous_ready_during_owner_start(self):
        php = os.getenv("TEST_PHP") or shutil.which("php")
        if not php:
            self.skipTest("Требуется PHP CLI")
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)/"eventhub-worker-v1"
            directory.mkdir()
            (directory/"ready").write_text("a"*32)
            with (directory/"publication").open("w") as publication, (directory/"owner").open("w") as owner:
                for lock in (publication, owner):
                    fcntl.flock(lock, fcntl.LOCK_EX)
                for action in ("ready", "request"):
                    probe = subprocess.run([php,"-n","-d","sys_temp_dir="+tmp,str(HELPER),action],
                                           capture_output=True, timeout=2)
                    self.assertEqual((probe.returncode, probe.stdout), (1, b""))
                self.assertFalse((directory/"request").exists())

    def test_real_boundary(self):
        php = os.getenv("TEST_PHP") or shutil.which("php")
        if not php:
            self.skipTest("Требуется PHP CLI")
        with tempfile.TemporaryDirectory() as tmp:
            cmd = [php, "-n", "-d", "sys_temp_dir="+tmp]
            env = dict(os.environ, APP_ENV="prod")
            code = ("require $argv[1]; workerBoundary(); touch('busy'); "
                    "while(!is_file('finish')) {clearstatcache();usleep(10000);} "
                    "touch('committed'); workerBoundary(); touch('duplicate');")
            p = subprocess.Popen([*cmd, "-r", code, str(HELPER)], cwd=tmp, env=env)
            try:
                until = time.monotonic()+3
                while not (Path(tmp)/"busy").exists() and time.monotonic()<until:
                    time.sleep(.01)
                gen = subprocess.check_output([*cmd,str(HELPER),"ready"],env=env,timeout=2)
                self.assertEqual(subprocess.check_output([*cmd,str(HELPER),"request"],env=env,timeout=2), gen)
                self.assertIsNone(p.poll())
                directory = Path(tmp)/"eventhub-worker-v1"
                self.assertFalse((directory/"ack").exists())
                (Path(tmp)/"finish").touch()
                self.assertEqual(p.wait(timeout=2),73)
                self.assertTrue((Path(tmp)/"committed").exists())
                self.assertEqual((directory/"ack").read_text(),gen.decode().strip())
                self.assertFalse((Path(tmp)/"duplicate").exists())
                # Новый процесс не подтверждает незавершённый запрос старого.
                (directory/"ack").unlink()
                self.assertEqual(subprocess.run([*cmd,"-r","require $argv[1]; workerBoundary();",str(HELPER)],
                                                env=env,timeout=2).returncode,74)
            finally:
                if p.poll() is None:
                    p.kill()
                    p.wait(timeout=2)

    def test_uncertain_timeout(self):
        with patch.object(w, "_inspect", return_value=info()), patch.object(w, "_ready",return_value=True), \
             patch.object(w, "_run",return_value=b"d"*32) as run, \
             patch.object(w.time,"monotonic",side_effect=[0,66]), self.assertRaisesRegex(RuntimeError,"не завершилась"):
            w._drain(PROJECT,"payment-refunds",info())
        self.assertEqual([x.args[1] for x in run.call_args_list],["update","exec"])

    def test_crash_is_not_ack(self):
        for change in ({"ExitCode":137},{"OOMKilled":True},{"Status":"restarting"}):
            state = info(status="exited",policy="no")
            state["State"].update(change)
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                w._finished(state)
        with patch.object(w,"_token",side_effect=["a"*32,"b"*32]), self.assertRaises(RuntimeError):
            w._finished(info(status="exited",policy="no"))
        with patch.object(w,"_token",return_value="a"*32), self.assertRaises(RuntimeError):
            w._finished(info(status="exited",policy="no"), "b"*32)

    def test_running_worker_replaced_after_ack(self):
        state = info()
        calls = []
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"worker-transfer.json"
            def run(*cmd, **kw):
                nonlocal state
                if "config" in cmd:
                    return json.dumps({"name":PROJECT,"services":{"exports":{
                        "image":NEW,"command":w._COMMANDS["exports"],"restart":"unless-stopped"}}})
                if "version" in cmd:
                    return b"1"
                if "update" in cmd:
                    state["HostConfig"]["RestartPolicy"]["Name"]="no"
                    calls.append("disable")
                elif "request" in cmd:
                    calls.append("request")
                    state["State"]["Status"]="exited"
                    return b"d"*32
                elif "rm" in cmd:
                    self.assertEqual(state["State"]["Status"],"exited")
                    self.assertEqual(json.loads(path.read_text())["id"],CID)
                    self.assertNotIn("-f",cmd)
                    calls.append("remove")
                    state=None
                elif "up" in cmd:
                    self.assertIsNone(state)
                    calls.append("start")
                    state=info(NEW)
                else:
                    self.fail(str(cmd))
            with patch.dict(w.release_preflight._held,{PROJECT:(os.getpid(),Path(tmp))}), \
                 patch.object(w,"_COMMANDS",{"exports":w._COMMANDS["exports"]}),patch.object(w,"_run",side_effect=run), \
                 patch.object(w,"_inspect",side_effect=lambda p,s:state),patch.object(w,"_ready",return_value=True), \
                 patch.object(w,"_token",return_value="d"*32):
                w.handoff(PROJECT,["docker","compose"],OLD,NEW)
                self.assertEqual(calls,["disable","request","remove","start"])
                self.assertFalse(path.exists())

    def test_resume_and_rollback(self):
        services = ["confirmations","exports"]
        commands = {s:w._COMMANDS[s] for s in services}
        for target,source in [(NEW,OLD),(OLD,NEW)]:
            with self.subTest(target=target), tempfile.TemporaryDirectory() as tmp:
                states = {"confirmations":info(target), "exports":None}
                path = Path(tmp)/"worker-transfer.json"
                path.write_text(json.dumps({"service":"exports","id":CID,"image":source}))
                def run(*cmd, **kw):
                    if "config" in cmd:
                        self.assertEqual(kw["env"]["EVENTHUB_WORKER_API"],target)
                        return json.dumps({"name":PROJECT,"services":{
                            s:{"image":target,"command":commands[s],"restart":"unless-stopped"} for s in services}})
                    if "version" in cmd:
                        return b"1"
                    self.assertIn("up",cmd)
                    self.assertEqual(cmd[-1],"exports")
                    self.assertIn("--no-recreate",cmd)
                    states["exports"]=info(target)
                with patch.dict(w.release_preflight._held,{PROJECT:(os.getpid(),Path(tmp))}), \
                     patch.object(w,"_COMMANDS",commands),patch.object(w,"_run",side_effect=run), \
                     patch.object(w,"_inspect",side_effect=lambda p,s:states[s]),patch.object(w,"_ready",return_value=True):
                    w.handoff(PROJECT, ["docker","compose"], source,target)
                    self.assertFalse(path.exists())
                    w.handoff(PROJECT, ["docker","compose"], source,target)

    def test_guard(self):
        with patch.object(w,"_run") as run, self.assertRaises(RuntimeError):
            w.handoff(PROJECT,[],OLD,NEW)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
