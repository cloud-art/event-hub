import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class SeedReviewGuard(unittest.TestCase):
    def test_refusal_precedes_first_cms_command(self):
        project = "eventhub-sync-test-fixture"
        script = Path(__file__).with_name("seed-review.sh").resolve()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            wrapper = root / "bx"
            wrapper.write_text("""#!/bin/sh
case "$*" in
    'ps -q cms') echo aaaa;;
    'ps -q db') echo bbbb;;
    *'/audit/seed-review.php clean') touch "$FIRST_PROBE"; exit 91;;
    *) exit 92;;
esac
""")
            docker = root / "docker"
            docker.write_text("""#!/bin/sh
case "$1:$5" in
    volume:*) owner=$SEED_REVIEW_PROJECT
        if [ "$FAULT" = volume ]; then owner=production; fi
        echo "local:0:$owner";;
    *) case "$4" in
        aaaa) echo "$SEED_REVIEW_PROJECT:cms:volume:${SEED_REVIEW_PROJECT}_www";;
        bbbb) owner=$SEED_REVIEW_PROJECT; volume=${owner}_db
            if [ "$FAULT" = label ]; then owner=production; fi
            if [ "$FAULT" = mount ]; then volume=production_db; fi
            echo "$owner:db:volume:$volume";;
        *) exit 93;;
    esac;;
esac
""")
            docker.chmod(0o700)
            probe = root / "first-probe"
            for name, fault, allowed in [
                ("", "", False), ("production", "", False), (project, "label", False),
                (project, "mount", False), (project, "volume", False), (project, "", True),
            ]:
                with self.subTest(name=name, fault=fault):
                    result = subprocess.run(["sh", script, wrapper], timeout=5, capture_output=True,
                                            env=dict(PATH=tmp+":"+os.defpath, FIRST_PROBE=str(probe),
                                                     SEED_REVIEW_PROJECT=name, FAULT=fault))
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(probe.exists(), allowed, result.stderr)
