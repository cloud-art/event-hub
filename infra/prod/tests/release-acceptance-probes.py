"""Непрерывные пробы публичного входа. На каждый маршрут свой график, не зависящий от ответа."""
import concurrent.futures
import hashlib
import json
import math
import threading
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser


class Card(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tag = None
        self.parts = {"h1": [], "data": []}

    def handle_starttag(self, tag, attrs):
        if tag == "h1":
            self.tag = tag
        if tag == "script" and dict(attrs).get("id") == "__NEXT_DATA__":
            self.tag = "data"

    def handle_endtag(self, tag):
        if tag == self.tag or (tag == "script" and self.tag == "data"):
            self.tag = None

    def handle_data(self, data):
        if self.tag:
            self.parts[self.tag].append(data)


class Probes:
    def __init__(self, web, api, output, period=.5):
        self.targets = {"web": web + "/events/print-studio", "api": api + "/api/v1/events/print-studio"}
        self.period = period
        self.output = output
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.sample)
        self.rows = []

    def probe(self, tick, planned, route, url):
        row = dict(tick=tick, route=route, planned=planned, start=time.time(), status=None,
                   bodyOK=False, version=None, timeout=False)
        try:
            with urllib.request.urlopen(url, timeout=4) as response:
                body = response.read()
                row.update(status=response.status, sha256=hashlib.sha256(body).hexdigest(), bytes=len(body))
                if route == "web":
                    card = Card()
                    card.feed(body.decode())
                    row.update(bodyOK="".join(card.parts["h1"]) == "Студия печатной графики",
                               version=json.loads("".join(card.parts["data"]))["buildId"])
                else:
                    event = json.loads(body)
                    row.update(version=response.headers.get("X-Acceptance-Image"),
                               bodyOK=(event["id"], event["title"]) == ("print-studio", "Студия печатной графики"))
        except Exception as exc:
            row.update(error=type(exc).__name__, status=getattr(exc, "code", row["status"]),
                       timeout=isinstance(getattr(exc, "reason", exc), TimeoutError))
        row["end"] = time.time()
        with self.lock:
            self.rows.append(row)
            self.output.write(json.dumps(row) + "\n")
            self.output.flush()

    def sample(self):
        base, utc = time.monotonic(), time.time()
        with concurrent.futures.ThreadPoolExecutor(max_workers=24) as pool:
            tick = 0
            while not self.stop.is_set():
                for route, url in self.targets.items():
                    pool.submit(self.probe, tick, utc + tick*self.period, route, url)
                tick += 1
                self.stop.wait(max(0, base + tick*self.period - time.monotonic()))

    def validate(self, windows):
        for route in self.targets:
            rows = sorted((r for r in self.rows if r["route"] == route), key=lambda r: r["tick"])
            if not rows or any(not r["bodyOK"] or not r["version"] or r["status"] != 200 for r in rows):
                raise ValueError(f"{route}: не все пробы дали версию и ожидаемое тело")
            if any(abs(r["start"]-r["planned"]) > self.period for r in rows):
                raise ValueError(f"{route}: нарушен график запросов")
            for name, start, end in windows:
                if sum(start <= r["start"] <= end for r in rows) < max(1, math.floor((end-start)/self.period)-1):
                    raise ValueError(f"{route}: недостаточно проб в интервале {name}")

    def inflight(self, output):
        while not self.stop.is_set():
            row = {"start": time.time()}
            try:
                with urllib.request.urlopen(self.targets["api"]+"?acceptance-inflight=1",timeout=8) as r:
                    row.update(version=r.headers["X-Acceptance-Image"], accepted=float(r.headers["X-Acceptance-Accepted"]),
                               status=r.status, bodyOK=json.load(r)["id"]=="print-studio")
            except Exception as exc:
                row.update(error=type(exc).__name__)
            row["end"]=time.time()
            output.write(json.dumps(row)+"\n")
            output.flush()
