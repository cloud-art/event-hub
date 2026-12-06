import json
import os
import subprocess
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import urlopen


class EventPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tag = None
        self.fields = {"h1": [], "span": [], "li": []}

    def handle_starttag(self, tag, attrs):
        self.tag = tag

    def handle_endtag(self, tag):
        self.tag = None

    def handle_data(self, data):
        if self.tag in self.fields:
            self.fields[self.tag].append(data.strip())


def check_delivery():
    source = Path(__file__).resolve().parents[2] / "infra/source/events.json"
    expected = [event for event in json.loads(source.read_text()) if event["published"]]
    project = os.environ.get("EVENTHUB_PROD_PROJECT", "eventhub-prod")
    # Адрес экспорта внутренний. Читаем его из той же сети, что и штатный импорт.
    result = subprocess.run(
        ["docker", "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.prod.yaml",
         "exec", "-T", "sync", "php", "-r",
         '$s=file_get_contents(getenv("BITRIX_EXPORT_URL")); if ($s===false) exit(1); echo $s;'],
        stdout=subprocess.PIPE, timeout=25, check=True,
    )
    try:
        exported = json.loads(result.stdout)
        for event in expected:
            slug = event["id"]
            matching = [item for item in exported if item["id"] == slug and item.get("published")]
            if len(matching) != 1:
                raise ValueError(f"{slug}: публикация в Битриксе не подтверждена")
            with urlopen(f"{os.environ['ACCOUNT_API_ORIGIN']}/api/v1/events/{slug}", timeout=15) as response:
                api = json.load(response)
            for key in ("id", "title", "venue", "speakers"):
                if api.get(key) != event[key] or matching[0].get(key) != event[key]:
                    raise ValueError(f"{slug}: поле {key} не совпадает с исходным каталогом")
            page = EventPage()
            with urlopen(f"{os.environ['ACCOUNT_WEB_ORIGIN']}/events/{slug}", timeout=20) as response:
                page.feed(response.read().decode("utf-8"))
            page.close()
            if (event["title"] not in page.fields["h1"] or event["venue"] not in page.fields["span"]
                    or not set(event["speakers"]).issubset(page.fields["li"])):
                raise ValueError(f"{slug}: карточка сайта не подтвердила название, площадку и спикеров")
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise RuntimeError(f"Первичная доставка каталога не подтверждена: {error}") from error
