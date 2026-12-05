import json
import os
from decimal import Decimal
from html import escape
from urllib.request import ProxyHandler, build_opener

http = build_opener(ProxyHandler({}))


def read(url):
    with http.open(url, timeout=10) as response:
        return response.read().decode("utf-8")


def check():
    web = os.environ["ACCOUNT_WEB_ORIGIN"]
    api = os.environ["ACCOUNT_API_ORIGIN"]
    for slug, paid in (("dev-open-meeting", False), ("dev-paid-meeting", True)):
        event = json.loads(read(f"{api}/api/v1/events/{slug}"))
        price = Decimal(str(event["price"]))
        if event["id"] != slug or not (price > 0 if paid else price == 0):
            raise ValueError(f"{slug}: тип карточки не подтверждён через API")
        if not event["title"] or f'<title>{escape(event["title"], quote=False)} | EventHub</title>' not in read(f"{web}/events/{slug}"):
            raise ValueError(f"{slug}: заголовок из API не найден на странице сайта")
    if json.loads(read(os.environ["DEV_GATEWAY_ORIGIN"] + "/health")).get("status") != "ok":
        raise ValueError("Шлюз не готов")
    mail = json.loads(read(f"http://localhost:{os.getenv('LOGIN_MAILPIT_PORT', '8026')}/api/v1/messages?limit=1"))
    if not isinstance(mail.get("messages"), list):
        raise ValueError("Почта не подтвердила доступ к списку писем")


if __name__ == "__main__":
    check()
    print("Обе карточки доступны через API и сайт, шлюз и почта ответили.")
