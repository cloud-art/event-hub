import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, call, patch
import sys

import revoke


ROOT = Path(__file__).resolve().parents[3]
PROJECT = "reviewroles-" + "0" * 24


class SafetyTests(unittest.TestCase):
    def test_bulk_seed_requires_opt_in_and_runs_once(self):
        steps = ["seed","stop","start","revoke"]
        script = ("import sys\nfor name in sys.argv[1:]:\n print('CONTROL '+name,flush=True)\n"
                  " if sys.stdin.readline().rstrip()!='OK '+name: sys.exit(1)\n")
        for enabled in (False, True):
            seed, remove = Mock(), Mock()
            with self.subTest(enabled=enabled), patch.object(revoke, "docker") as docker:
                args = [sys.executable,"-c",script,*steps]
                if enabled:
                    revoke.check_browser(args, "copy-export", remove, seed)
                    seed.assert_called_once_with()
                    self.assertEqual(docker.call_args_list, [call("stop","-t","3","copy-export"),call("start","copy-export")])
                else:
                    with self.assertRaises(RuntimeError):
                        revoke.check_browser(args, "copy-export", remove)
                    docker.assert_not_called()
                remove.assert_called_once_with()

    def test_existing_login_and_interrupted_build(self):
        for scenario in ("legacy", "interrupted", "foreign", "revoked"):
            with self.subTest(scenario=scenario), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                state = root/".local-login"
                settings = root/"apps/bitrix/.local/settings.env"
                settings.parent.mkdir(parents=True)
                settings.write_text("test\n")
                (root/"infra/login").mkdir(parents=True)
                (root/"infra/login/assign-organizer.php").touch()
                (root/"infra/prepare-doubles.sh").write_text("exit 0\n")
                for name, body in {
                    "docker": 'test "$1 $2" = "volume ls" || exit 99\n'
                              'if [ -f volume ]; then echo "$LOGIN_PROJECT-bx-catalog_postgres"; fi\n',
                    "make": 'touch volume\nif [ -f fail ]; then exit 23; fi\n',
                    "compose": 'echo "$*" >> calls\ncase " $* " in *" prepare "*) '
                               'case " $* " in *" run "*) [ ! -f revoked ] || exit 24; echo "11 22";; esac;; esac\n',
                }.items():
                    command = root/name
                    command.write_text("#!/bin/sh\n"+body)
                    command.chmod(0o700)
                def launch(mode):
                    return subprocess.run(["sh", ROOT/"infra/login/stand.sh", mode], cwd=root,
                                          env={"PATH":directory+":"+os.environ["PATH"],"LOGIN_PROJECT":PROJECT,
                                               "COMPOSE":"compose"}, capture_output=True, text=True, timeout=5)

                if scenario == "interrupted":
                    (root/"fail").touch()
                    self.assertEqual(launch("login-localhost-up").returncode, 23)
                    self.assertTrue((state/"build-pending").is_file())
                    (root/"fail").unlink()
                    self.assertEqual(launch("login-localhost-up").returncode, 0)
                    self.assertIn("REVIEW_EXISTING=0", (root/"calls").read_text())
                    self.assertFalse((state/"build-pending").exists())
                elif scenario == "foreign":
                    state.mkdir()
                    (state/"build-pending").write_text("another-project:/other/clone")
                    self.assertNotEqual(launch("login-up").returncode, 0)
                    self.assertFalse((root/"calls").exists())
                else:
                    state.mkdir()
                    (state/"tls").mkdir()
                    for kind in ("account","organizer","admin"):
                        (state/(kind+".json")).write_text("{}")
                    if scenario == "revoked":
                        (root/"revoked").touch()
                    result = launch("login-up")
                    self.assertEqual(result.returncode, 24 if scenario == "revoked" else 0)
                    calls = (root/"calls").read_text()
                    self.assertIn("REVIEW_EXISTING=1", calls)
                    for mutation in ("staff-role.php grant", "REVIEW_ORGANIZER_ID=", "bitrix-staff-link.php link"):
                        self.assertNotIn(mutation, calls)
                    self.assertEqual((state/"demo-staff").exists(), scenario == "legacy")

    def test_control_protocol_and_recovery(self):
        for commands, success in ((["stop","start","revoke"], True), (["stop"], False),
                                  (["start"], False)):
            with self.subTest(commands=commands), patch.object(revoke, "docker") as docker:
                action = Mock()
                script = ("import sys\nfor name in sys.argv[1:]:\n"
                          " print('CONTROL '+name, flush=True)\n"
                          " if sys.stdin.readline().rstrip() != 'OK '+name: sys.exit(1)\n")
                args = [sys.executable, "-c", script, *commands]
                if success:
                    revoke.check_browser(args, "own-container-id", action)
                else:
                    with self.assertRaises(RuntimeError):
                        revoke.check_browser(args, "own-container-id", action)
                self.assertEqual(docker.call_args_list, [] if commands == ["start"] else
                                 [call("stop","-t","3","own-container-id"),call("start","own-container-id")])
                action.assert_called_once_with()

    def test_unknown_project_never_calls_docker(self):
        for project in ("", "eventhub-login", "reviewroles-shared", PROJECT + "/other"):
            with self.subTest(project=project), patch.dict(os.environ, LOGIN_PROJECT=project), \
                    patch.object(revoke, "docker") as docker, self.assertRaises(RuntimeError):
                revoke.run()
            docker.assert_not_called()

    def test_wrong_worktree_stops_before_mutation(self):
        with patch.dict(os.environ, LOGIN_PROJECT=PROJECT), patch.object(revoke, "docker", return_value="abc") as docker, \
                patch.object(revoke, "inspect", return_value={"Config":{"Labels":{
                    "com.docker.compose.project.working_dir":"/some-other-clone"}}}), \
                self.assertRaisesRegex(RuntimeError, "Чужой каталог"):
            revoke.run()
        self.assertEqual([call.args[0] for call in docker.call_args_list], ["ps"])

    def test_no_marker_never_grants_on_existing_state(self):
        for mode in ("login-up", "login-localhost-up"):
            for existing in ("credentials", "volume"):
                with self.subTest(mode=mode, existing=existing), tempfile.TemporaryDirectory() as directory:
                    root = Path(directory)
                    settings = root/"apps/bitrix/.local/settings.env"
                    settings.parent.mkdir(parents=True)
                    settings.write_text("test\n")
                    if existing == "credentials":
                        (root/".local-login").mkdir()
                        (root/".local-login/organizer.json").write_text("{}")
                    mock = root/"docker"
                    mock.write_text('#!/bin/sh\n[ "$1 $2" = "volume ls" ] || exit 99\n'
                                    'echo "$LOGIN_PROJECT-bx-catalog_postgres"\n')
                    mock.chmod(0o700)
                    result = subprocess.run(["sh", ROOT/"infra/login/stand.sh", mode], cwd=root,
                                            env={"PATH":directory+":"+os.environ["PATH"],"LOGIN_PROJECT":PROJECT},
                                            capture_output=True, text=True, timeout=5)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Роли не выдаются", result.stderr)
                    self.assertFalse((root/".local-login/demo-staff").exists())
