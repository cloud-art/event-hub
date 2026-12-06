import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from hashlib import sha256


class ArchiveTest(unittest.TestCase):
    def test_retry_after_bad_download_and_existing_bad_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            script = root / "bootstrap.sh"
            original = Path(__file__).resolve().parents[1] / script.name
            good = b"test archive"
            script.write_text(original.read_text().replace(
                "776874b8d45ebae148d50a37b7059a8296dacc8ffc6e910fb4d49295910a268e",
                sha256(good).hexdigest(),
            ))
            curl = root / "curl"
            curl.write_text('#!/bin/sh\nwhile [ "$1" != --output ]; do shift; done\ncp "$PAYLOAD" "$2"\n')
            curl.chmod(0o700)
            (root / ".local").mkdir()
            (root / ".local/settings.env").write_text("# тест\n")
            payload = root / "payload"
            archive = root / ".local/business_encode.tar.gz"
            env = dict(os.environ, PATH=tmp + os.pathsep + os.environ["PATH"], PAYLOAD=str(payload))

            def bootstrap():
                return subprocess.run([shutil.which("sh"), script], env=env, capture_output=True, timeout=5)

            payload.write_bytes(b"bad")
            self.assertNotEqual(bootstrap().returncode, 0)
            self.assertFalse(archive.exists())
            self.assertEqual(list(archive.parent.glob("*.part.*")), [])
            payload.write_bytes(good)
            self.assertEqual(bootstrap().returncode, 0)
            archive.write_bytes(b"old broken cache")
            self.assertEqual(bootstrap().returncode, 0)
            self.assertEqual(archive.read_bytes(), good)
            payload.unlink()
            self.assertEqual(bootstrap().returncode, 0)
