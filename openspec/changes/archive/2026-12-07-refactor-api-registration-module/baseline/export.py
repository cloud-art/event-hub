#!/usr/bin/env python3
"""Экспорт для эталона модуля Registration: export.py <файл>.

Основа — зафиксированный экспорт infra/test/export/events.json (city-archive). Мероприятия открыты для записи;
у reg-soon и reg-admin-soon начало через 20 минут от момента генерации (отмена уже закрыта, запись ещё открыта).
"""
import copy, datetime, hashlib, json, os, sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), *[os.pardir] * 5)
base = next(e for e in json.load(open(os.path.join(root, 'infra/test/export/events.json'))) if e['id'] == 'city-archive')
soon = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=20)).replace(microsecond=0)
soon = soon.astimezone(datetime.timezone(datetime.timedelta(hours=5))).isoformat()
far = '2100-01-01T12:00:00+05:00'
spec = [
    ('reg-free', 'hybrid', '0', 2, far, None),
    ('reg-online', 'online', '0', None, far, 'https://stream.example.invalid/live'),
    ('reg-soon', 'onsite', '0', 5, soon, None),
    ('reg-paid', 'onsite', '125.00', 20, far, None),
    ('reg-closed', 'onsite', '0', 5, far, None),
    ('reg-admin', 'onsite', '0', 3, far, None),
    ('reg-admin-soon', 'onsite', '0', 3, soon, None),
]
events = []
for id_, fmt, price, capacity, starts, stream in spec:
    e = copy.deepcopy(base)
    e.update(id=id_, title='Эталон '+id_, format=fmt, price=price, hallCapacity=capacity, startsAt=starts, streamUrl=stream,
             registrationOpensAt='2099-01-01T09:00:00+05:00' if id_ == 'reg-closed' else '2000-01-01T09:00:00+05:00',
             contentRevision=hashlib.sha256(id_.encode()).hexdigest())
    if fmt == 'online':
        e['venue'] = 'Онлайн'
    events.append(e)
json.dump(events, open(sys.argv[1], 'w'), ensure_ascii=False)
