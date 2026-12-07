#!/usr/bin/env python3
"""Учебная нагрузка приёма уведомлений шлюза: webhook-load.py <адрес API> <секрет> > load.json.

Профиль (одинаковый до и после изменений, без случайности кроме UUID):
- seq: 100 последовательных уникальных уведомлений;
- burst: 3 серии по 300 запросов в 10 параллельных потоков — 200 новых уведомлений, 50 точных повторов
  и 50 повторов с UUID в верхнем регистре (ветка сравнения JSONB), как дубли шлюза.
Уведомления подписаны HMAC-SHA256 от исходного тела. Время — от отправки до получения ответа, мс.
"""
import concurrent.futures, hashlib, hmac, json, statistics, sys, time, urllib.request, uuid

base, secret = sys.argv[1], sys.argv[2].encode()


def body(event, payment, order, upper=False):
    raw = {'id': event, 'type': 'notification', 'event': 'payment.succeeded', 'created_at': '2026-12-07T10:00:00.000Z',
           'object': {'id': payment, 'status': 'succeeded', 'paid': True, 'amount': {'value': '1.00', 'currency': 'RUB'},
                      'captured_at': '2026-12-07T10:00:00.000Z', 'metadata': {'order_id': order}}}
    if upper:
        raw['id'], raw['object']['id'], raw['object']['metadata']['order_id'] = event.upper(), payment.upper(), order.upper()
    return json.dumps(raw).encode()


def send(raw, event):
    req = urllib.request.Request(base + '/webhooks/gateway', data=raw, method='POST', headers={
        'Content-Type': 'application/json', 'X-Gateway-Event-Id': event,
        'X-Gateway-Signature': 'sha256=' + hmac.new(secret, raw, hashlib.sha256).hexdigest()})
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            status = r.status
    except urllib.error.HTTPError as e:
        status = e.code
    return status, (time.perf_counter() - started) * 1000


def summary(results):
    ms = sorted(m for _, m in results)
    q = statistics.quantiles(ms, n=100)
    codes = {}
    for s, _ in results:
        codes[str(s)] = codes.get(str(s), 0) + 1
    return {'requests': len(ms), 'codes': codes, 'p50_ms': round(q[49], 1), 'p95_ms': round(q[94], 1),
            'p99_ms': round(q[98], 1), 'max_ms': round(ms[-1], 1), 'mean_ms': round(statistics.mean(ms), 1)}


def fresh():
    return str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())


for _ in range(10):  # прогрев: кеш контейнера и opcache встроенного сервера
    e, p, o = fresh()
    send(body(e, p, o), e)
seq = []
for _ in range(100):
    e, p, o = fresh()
    seq.append(send(body(e, p, o), e))
burst = []
with concurrent.futures.ThreadPoolExecutor(10) as pool:
    for _ in range(3):
        items = [fresh() for _ in range(200)]
        jobs = [(body(e, p, o), e) for e, p, o in items]
        jobs += [(body(e, p, o), e) for e, p, o in items[:50]]
        jobs += [(body(e, p, o, True), e.upper()) for e, p, o in items[50:100]]
        burst += list(pool.map(lambda j: send(*j), jobs))
print(json.dumps({'seq': summary(seq), 'burst': summary(burst)}, indent=1))
