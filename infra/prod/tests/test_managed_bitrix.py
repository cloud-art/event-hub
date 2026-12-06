import json
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import managed_bitrix as bx


class InstallationTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.cms = bx.Installation("eventhub-prod-unit", Path(directory.name))
        self.stages = []
        self.network = True
        self.phase = None
        self.labels = {"com.docker.compose.project": self.cms.project, "com.docker.compose.network": "default"}
        self.rows = json.loads(Path("infra/source/events.json").read_text())

    def docker(self, stage, args, **kwargs):
        self.stages.append(stage)
        if stage == "тома Docker" and self.phase:
            return "\n".join(self.cms.project + "_bitrix-" + k for k in ("db", "www"))
        if stage == "принадлежность тома":
            return json.dumps([{"Labels": {**self.labels, "com.docker.compose.volume": args[-1].split("_")[1]}}])
        if stage == "сети Docker" and self.network:
            return self.cms.project + "_default"
        if stage == "выделение подсети Docker":
            raise RuntimeError("Нет подсети")
        if stage == "сеть проекта":
            return json.dumps([{"Labels": self.labels}])
        if stage == "экспорт":
            self.assertIn("--wait", args)
        if stage == "регистрация модуля":
            return "1"
        if stage == "чтение экспорта":
            return json.dumps(self.rows)
        return ""

    def prepare(self, phase=None, accepted=False):
        self.phase = phase
        if phase:
            self.cms.mark(phase)
        with patch.object(bx, "run", side_effect=self.docker), patch.dict(
                os.environ, {"BITRIX_ACCEPT_LICENSE": "1" if accepted else ""}):
            return self.cms.prepare(False, [])

    def test_requires_consent_before_install(self):
        with self.assertRaisesRegex(RuntimeError, "BITRIX_ACCEPT_LICENSE"):
            self.prepare()
        self.assertEqual(self.stages, ["тома Docker"])

    def test_incomplete_credentials(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(KeyError):
            bx.configuration(os.environ.__getitem__, self.fail, [])

    def test_network_exhaustion_before_storage(self):
        self.network = False
        with self.assertRaisesRegex(RuntimeError, "Нет подсети"):
            self.prepare(accepted=True)
        self.assertFalse(self.cms.receipt.exists())
        self.assertNotIn("распаковка", self.stages)

    def test_foreign_network(self):
        self.labels["com.docker.compose.project"] = "other"
        with self.assertRaisesRegex(RuntimeError, "Сеть"):
            self.prepare(accepted=True)
        self.assertFalse(self.cms.receipt.exists())

    def test_seed_retry_then_seal(self):
        self.assertTrue(self.prepare("seed"))
        self.assertIn("первичное наполнение", self.stages)
        self.assertEqual(self.cms.receipt.read_text(), "seeded")
        self.stages.clear()
        self.assertTrue(self.prepare("seeded"))
        self.assertNotIn("первичное наполнение", self.stages)
        self.assertFalse(self.prepare("delivered"))

    def test_wrong_links_never_seal(self):
        self.rows[0]["speakers"] = []
        with self.assertRaisesRegex(RuntimeError, "XML_ID"):
            self.prepare("seed")
        self.assertEqual(self.cms.receipt.read_text(), "seed")

    def test_interrupted_unpack_then_editor_change(self):
        root = self.cms.receipt.parent
        src = root / "index.php"
        src.write_text("original")
        archive = subprocess.check_output(["tar", "-czf", "-", "index.php"], cwd=root, timeout=5)
        cmd = ["sh", str(Path("apps/bitrix/unpack-prod.sh").resolve())]
        def unpack(data):
            return subprocess.run(cmd, input=data, capture_output=True, cwd=root, timeout=5).returncode
        self.assertNotEqual(unpack(archive[:-12]), 0)
        self.assertFalse((root / "site").exists())
        self.assertEqual(unpack(archive), 0)
        published = root / "site/index.php"
        self.assertEqual(published.read_text(), "original")
        published.write_text("edited")
        self.assertEqual(unpack(archive), 0)
        self.assertEqual(published.read_text(), "edited")
