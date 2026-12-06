import json
import os
from decimal import Decimal
from html.parser import HTMLParser
from urllib.request import ProxyHandler, build_opener

http = build_opener(ProxyHandler({}))


class PageTitle(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = None
        self.value = None

    def handle_starttag(self, tag, attrs):
        if tag == "title" and self.value is None:
            self.parts = []

    def handle_data(self, data):
        if self.parts is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "title" and self.parts is not None:
            self.value = "".join(self.parts)
            self.parts = None


def read(url, timeout=10):
    with http.open(url, timeout=timeout) as response:
        return response.read().decode("utf-8")


def check():
    web = os.environ["ACCOUNT_WEB_ORIGIN"]
    api = os.environ["ACCOUNT_API_ORIGIN"]
    for slug, paid in ((os.environ["DEV_FREE_ID"], False), (os.environ["DEV_PAID_ID"], True)):
        event = json.loads(read(f"{api}/api/v1/events/{slug}"))
        price = Decimal(str(event["price"]))
        if event["id"] != slug or not (price > 0 if paid else price == 0):
            raise ValueError(f"{slug}: тип карточки не подтверждён через API")
        page = PageTitle()
        page.feed(read(f"{web}/events/{slug}", timeout=60))
        page.close()
        if not event["title"] or page.value != f'{event["title"]} | EventHub':
            raise ValueError(f"{slug}: заголовок из API не найден на странице сайта")
    if json.loads(read(os.environ["DEV_GATEWAY_ORIGIN"] + "/health")).get("status") != "ok":
        raise ValueError("Шлюз не готов")
    mail = json.loads(read(f"http://localhost:{os.getenv('LOGIN_MAILPIT_PORT', '8026')}/api/v1/messages?limit=1"))
    if not isinstance(mail.get("messages"), list):
        raise ValueError("Почта не подтвердила доступ к списку писем")


if __name__ == "__main__":
    check()
    print("Обе карточки доступны через API и сайт, шлюз и почта ответили.")
