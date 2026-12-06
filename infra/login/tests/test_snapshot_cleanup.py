import json
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("snapshot-route.sh").resolve()


class SnapshotCleanup(unittest.TestCase):
    def test_build_failure_and_signal(self):
        for action, code in (("fail", 17), ("term", 143)):
            with self.subTest(action=action), tempfile.TemporaryDirectory() as work:
                root = Path(work)
                rows = [{"id": name, "organizerId": owner, "price": price, "published": True}
                        for name, owner, price in (("print-studio", "2", 0), ("city-archive", None, 0),
                                                   ("dev-open-meeting-2", None, 0), ("dev-paid-meeting-2", None, 1))]
                files = []
                for version in (4000000000000000001, 4000000000000000002):
                    path = root / str(version)
                    path.write_text(json.dumps([dict(row, assignmentVersion=version) for row in rows]))
                    files.append(path)
                # config читает YAML локально; все остальные вызовы Docker ниже подменены.
                stage = subprocess.run(["bash", SCRIPT, "stage", *files], capture_output=True,
                                       text=True, timeout=15, check=True)
                state = Path(stage.stdout.strip())
                self.addCleanup(shutil.rmtree, state)
                docker = root / "docker"
                docker.write_text("""#!/bin/sh
printf '%s\\n' "$*" >> "$CALLS"
case "$1 $2" in
    'info --format') echo fixture;;
    'compose --env-file') case "$*" in *' build '*)
        touch "$LIVE"
        if [ "$ACTION" = term ]; then kill -TERM "$SHELL_PID"; fi
        exit 17;; *) exit 99;; esac;;
    'container ls') if [ -f "$LIVE" ]; then echo fixture-id; fi;;
    'container rm') [ "$3 $4" = '-fv fixture-id' ] && rm "$LIVE";;
    'image ls'|'ps -aq'|'volume ls'|'network ls') ;;
    *) exit 99;;
esac""")
                docker.chmod(0o700)
                ss = root / "ss"
                ss.write_text("#!/bin/sh\nexit 0\n")
                ss.chmod(0o700)
                env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", ACTION=action,
                           LIVE=str(root/"live"), CALLS=str(root/"calls"), ROUTE_SLOT="1")
                result = subprocess.run(["bash", "-c", 'export SHELL_PID=$$; exec bash "$@"',
                                         "_", SCRIPT, "create", state], env=env, timeout=20,
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertFalse((state/"secret").exists())
                self.assertFalse((root/"live").exists())
                self.assertTrue((state/"cleaned").is_file())
                self.assertIn(f"код={code} этап=build", (state/"protocol.tsv").read_text())
                calls = (root/"calls").read_text()
                self.assertNotIn("eventhub-login", calls)
                for line in calls.splitlines():
                    if line.startswith(("container ls", "volume ls", "network ls")):
                        self.assertIn("label=com.docker.compose.project="+state.name.lower(), line)
