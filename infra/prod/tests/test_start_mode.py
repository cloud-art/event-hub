import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]


class StartModeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        (self.work / "infra").mkdir()
        shutil.copy(ROOT / "Makefile", self.work)
        shutil.copy(ROOT / "infra/start.sh", self.work / "infra")
        self.bin = self.work / "bin"
        self.bin.mkdir()
        for name in ("sh", "cat"):
            (self.bin / name).symlink_to(shutil.which(name))
        for name, body in {
            "make": 'echo "make:$*:$EVENTHUB_DEV_ALIASES:$LOGIN_HOST:$LOGIN_API_PORT:$BITRIX_ACCEPT_LICENSE" >> calls',
            "python3": 'echo "python3:$*:${BITRIX_ACCEPT_LICENSE-unset}" >> calls\nexit 23',
        }.items():
            path = self.bin / name
            path.write_text("#!/bin/sh\n" + body + "\n")
            path.chmod(0o755)

    def run_make(self, mode=None, file_mode=None):
        if file_mode is not None:
            (self.work / ".eventhub-env").write_text(file_mode)
        env = {"PATH": str(self.bin)}
        if mode is not None:
            env["EVENTHUB_ENV"] = mode
        return subprocess.run([shutil.which("make")], cwd=self.work, env=env,
                              capture_output=True, text=True, timeout=5)

    def test_default_starts_localhost(self):
        result = self.run_make()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.work / "calls").read_text().splitlines(),
                         ["make:login-localhost-up:1:localhost:3182:1"])

    def test_explicit_prod_failure_does_not_fall_back_to_dev(self):
        result = self.run_make("prod", file_mode="dev\n")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.work / "calls").read_text().splitlines(),
                         ["python3:infra/prod/start.py:unset"])

    def test_invalid_mode_never_starts(self):
        for mode, file_mode in (("", "dev\n"), ("unknown", "dev\n"),
                                (None, ""), (None, "unknown\n")):
            with self.subTest(mode=mode, file_mode=file_mode):
                result = self.run_make(mode, file_mode)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.work / "calls").exists())
