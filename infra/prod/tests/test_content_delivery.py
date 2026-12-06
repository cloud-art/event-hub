import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import content_delivery


class FirstDelivery(unittest.TestCase):
    def setUp(self):
        source = Path(__file__).resolve().parents[3] / "infra/source/events.json"
        self.seed = json.loads(source.read_text())
        self.export = self.enterContext(patch.object(content_delivery.subprocess, "run"))
        self.export.return_value.stdout = json.dumps(self.seed).encode()
        self.omit_speakers = False
        self.enterContext(patch.dict(os.environ, ACCOUNT_WEB_ORIGIN="https://web.test",
                                     ACCOUNT_API_ORIGIN="https://api.test"))
        self.enterContext(patch.object(content_delivery, "urlopen", side_effect=self.respond))

    def respond(self, url, timeout):
        event = next(e for e in self.seed if e["id"] == url.rsplit("/", 1)[1])
        if "/api/" in url:
            return io.BytesIO(json.dumps(event).encode())
        names = "".join(f"<li>{speaker}</li>" for speaker in event["speakers"])
        if self.omit_speakers:
            names = f"<script>{json.dumps(event, ensure_ascii=False)}</script>"
        return io.BytesIO(f'<h1>{event["title"]}</h1><span>{event["venue"]}</span>{names}'.encode())

    def test_delivery(self):
        content_delivery.check_delivery()

    def test_missing_export(self):
        self.export.return_value.stdout = b"[]"
        with self.assertRaisesRegex(RuntimeError, "публикация"):
            content_delivery.check_delivery()

    def test_hidden_speakers_do_not_count(self):
        self.omit_speakers = True
        with self.assertRaisesRegex(RuntimeError, "карточка"):
            content_delivery.check_delivery()
