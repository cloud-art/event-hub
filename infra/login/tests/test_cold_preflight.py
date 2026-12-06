import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("cold-preflight.sh").resolve()
SHA = "a" * 40


class ColdPreflight(unittest.TestCase):
    def test_inventory(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            commands = {
                "git": '''case "$*" in
                    'rev-parse --show-toplevel') pwd;;
                    'rev-parse HEAD') echo "$SHA";;
                    'status --porcelain --ignore-submodules=none'|'--version'|'rev-parse HEAD HEAD:product-test') ;;
                    *) exit 9;; esac''',
                "docker": '''case "$1 $2" in
                    'context show') echo default;;
                    'context inspect') echo unix:///var/run/docker.sock;;
                    'system df') echo "Build Cache:${CACHE:-0}";;
                    'volume ls') printf %s "${VOLUME:-}";;
                    'compose version'|'ps -aq'|'image ls'|'network ls'|'version --format');;
                    *) exit 9;; esac''',
                "ss": 'printf %s "${PORT:-}"',
            }
            for cmd, body in commands.items():
                path = root / cmd
                path.write_text("#!/bin/sh\n" + body)
                path.chmod(0o700)
            for extra, error in (({}, None), ({"CACHE": "1"}, "кеш"),
                                 ({"VOLUME": "original"}, "Docker не пуст"),
                                 ({"PORT": "3181"}, "Порты"),
                                 ({"DOCKER_HOST": "tcp://example.invalid"}, "переопределений")):
                with self.subTest(extra=extra):
                    result = subprocess.run(["bash", SCRIPT, SHA], cwd=root,
                                            env={"PATH": f"{root}:{os.defpath}", "SHA": SHA, **extra},
                                            capture_output=True, text=True, timeout=5)
                    if error:
                        self.assertNotEqual(0, result.returncode)
                        self.assertIn(error, result.stderr)
                    else:
                        self.assertEqual(0, result.returncode, result.stderr)
