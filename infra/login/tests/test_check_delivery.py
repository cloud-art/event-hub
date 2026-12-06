import os
import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "check-delivery.py"))["check"]


class DeliveryTitleTest(unittest.TestCase):
    def test_ssr_title(self):
        for html, valid in (
            ('<title data-next-head="">A &amp; B &#124; EventHub</title>', True),
            ("<title>A &amp; B | EventHub</title>", True),
            ("<title>A &amp; B | EventHub </title>", False),
            ("<h1>A &amp; B | EventHub</h1>", False),
        ):
            responses = []
            for slug, price in (("dev-open-meeting-2", 0), ("dev-paid-meeting-2", 125)):
                responses.extend([f'{{"id":"{slug}","price":{price},"title":"A & B"}}', html])
            responses.extend(['{"status":"ok"}', '{"messages":[]}'])
            origins = {"ACCOUNT_WEB_ORIGIN": "web", "ACCOUNT_API_ORIGIN": "api", "DEV_GATEWAY_ORIGIN": "gateway"}
            origins.update(DEV_FREE_ID="dev-open-meeting-2", DEV_PAID_ID="dev-paid-meeting-2")
            with self.subTest(html=html), patch.dict(os.environ, origins), \
                    patch.dict(check.__globals__, read=Mock(side_effect=responses)):
                if valid:
                    check()
                else:
                    with self.assertRaisesRegex(ValueError, "заголовок"):
                        check()
