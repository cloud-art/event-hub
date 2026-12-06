"""Проверка stand.sh без стенда. Нужен PHP CLI либо локальный образ из TEST_PHP_IMAGE."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


LOGIN = Path(__file__).resolve().parents[1]

# Compose сохраняет фактический PHP и аргументы последней проверки.
COMPOSE = """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
def step(name):
    with open('steps', 'a') as log:
        print(name, file=log)
    if os.getenv('FAIL_AT') == name:
        sys.exit(1)
if 'run' in args and args[-1] == 'prepare':
    assert all(v in args and os.environ[v] == key for v, key in
               [('DEV_FREE_ID','dev-open-meeting-2'), ('DEV_PAID_ID','dev-paid-meeting-2')])
    step(next(v for v in args if v.startswith('REVIEW_EXISTING=')))
    print('12 34')
elif 'grant' in args or 'link' in args:
    step(args[-3])
elif 'REVIEW_ORGANIZER_ID=12' in args:
    step('assign')
elif 'REVIEW_CREDENTIALS' in args:
    step('cms-user')
    print('56')
elif 'php83' in args and '-r' in args:
    step('cms-link')
elif 'php' in args and '-r' in args:
    step('events')
    Path('probe').write_text(json.dumps(args[args.index('-r')+1:]))
    sys.exit(int(os.environ['PROBE_STATUS']))
"""


class StandAssignments(unittest.TestCase):
    def run_stand(self, existing, *, fail="", probe_status=0):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for directory in ("bin", "infra/login", "apps/bitrix/.local"):
            (root / directory).mkdir(parents=True)
        (root / "apps/bitrix/.local/settings.env").write_text("fixture\n")
        for name in ("cms-organizer.php", "assign-organizer.php", "check-delivery.py"):
            (root / "infra/login" / name).touch()
        (root / "infra/prepare-doubles.sh").touch()
        for name, body in {"docker": "#!/bin/sh\n[ \"$1 $2\" = 'volume ls' ]",
                           "make": "#!/bin/sh\ncase \"$*\" in bitrix-up) ;; *bitrix-dev-meetings) echo 'dev-open-meeting-2 dev-paid-meeting-2';; *) exit 1;; esac",
                           "compose": COMPOSE}.items():
            path = root / "bin" / name
            path.write_text(body)
            path.chmod(0o700)
        state = root / ".local-login"
        if existing:
            state.mkdir()
            (state / "demo-staff").write_text("fixture-bx\n")
            for kind in ("account", "organizer", "admin"):
                (state / (kind + ".json")).write_text("{}\n")
        env = dict(PATH=f"{root}/bin:{os.defpath}", COMPOSE="compose", LOGIN_PROJECT="fixture",
                   EVENTHUB_DEV_ALIASES="1", FAIL_AT=fail, PROBE_STATUS=str(probe_status))
        result = subprocess.run(["sh", LOGIN / "stand.sh", "login-localhost-up"], cwd=root,
                                env=env, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, int(bool(fail or probe_status)), result.stderr)
        steps = (root / "steps").read_text().splitlines()
        if result.returncode == 0:
            self.assertEqual((state / "dev-meetings").read_text(), "dev-open-meeting-2 dev-paid-meeting-2\n")
            for key in ("dev-open-meeting-2", "dev-paid-meeting-2"):
                self.assertIn(f"http://localhost:3181/events/{key}".encode(), result.stdout)
        if existing:
            self.assertFalse({"assign", "grant", "link"}.intersection(steps))
            for kind in ("account", "organizer", "admin"):
                self.assertEqual((state / (kind + ".json")).read_text(), "{}\n")
        probe = root / "probe"
        return steps, json.loads(probe.read_text()) if probe.exists() else None

    def test_preceding_failures(self):
        stages = ["REVIEW_EXISTING=1", "cms-user", "cms-link"]
        for i, stage in enumerate(stages):
            with self.subTest(stage=stage):
                steps, probe = self.run_stand(True, fail=stage)
                self.assertEqual(steps, stages[:i+1])
                self.assertIsNone(probe)

    def test_current_links(self):
        self.run_stand(True)

    def test_poll(self):
        # Подменены только зависимости PHP-проверки: источник, соединение и часы.
        prelude = r"""
namespace App\Organizer { class Participants {
    function events(int $id): array {
        if ($id !== 12) throw new \LogicException();
        return array_map(fn($id) => ['id'=>$id], $GLOBALS['events']);
    }
} }
namespace Fixture {
use App;
class PDO { }
function time() { static $now=0; return $now+=60; }
function sleep($s) {}
"""
        image = os.environ.get("TEST_PHP_IMAGE")
        php = (["docker", "run", "--pull=never", "--rm", "-i", "--network=none", "--read-only",
                "--cap-drop=ALL", "--security-opt=no-new-privileges", "--entrypoint=php", image]
               if image else [shutil.which("php") or "php"])
        for existing, events, status in (
            (False, ["print-studio"], 0), (False, ["print-studio", "city-archive"], 1),
            (True, ["city-archive", "print-studio"], 0), (True, ["city-archive"], 1),
            (True, [], 1),
        ):
            with self.subTest(existing=existing, events=events):
                steps, (code, *args) = self.run_stand(existing, probe_status=status)
                self.assertEqual(steps, ["REVIEW_EXISTING="+str(int(existing))]
                                 + ([] if existing else ["assign", "grant", "grant"])
                                 + ["cms-user", "cms-link", "events"])
                code = code.replace('require "vendor/autoload.php";', '')
                source = prelude + "$GLOBALS['events']=" + json.dumps(events) + ";\n" + code + "\n}"
                result = subprocess.run([*php, "-r", source, "--", *args], capture_output=True, timeout=20)
                self.assertEqual(result.returncode, status, result.stderr)
                if status:
                    self.assertIn("Не подтверждено назначение".encode(), result.stderr)


if __name__ == "__main__":
    unittest.main()
