#!/usr/bin/env python3
"""Экспорт для эталона платёжного модуля: export.py <файл>.

Основа — зафиксированный экспорт infra/test/export/events.json (city-archive). Все мероприятия платные,
открыты для записи и начинаются в 2100 году (граница 24 часов для возврата при отмене не достигается).
"""
import copy, hashlib, json, os, sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), *[os.pardir] * 4)
base = next(e for e in json.load(open(os.path.join(root, 'infra/test/export/events.json'))) if e['id'] == 'city-archive')
spec = [('pay-a', '125.00', 20), ('pay-b', '125.00', 20), ('pay-c', '2.50', 10), ('pay-load', '1.00', 5)]
events = []
for id_, price, capacity in spec:
    e = copy.deepcopy(base)
    e.update(id=id_, title='Эталон '+id_, format='onsite', price=price, hallCapacity=capacity,
             startsAt='2100-01-01T12:00:00+05:00', registrationOpensAt='2000-01-01T09:00:00+05:00', streamUrl=None,
             contentRevision=hashlib.sha256(id_.encode()).hexdigest())
    events.append(e)
json.dump(events, open(sys.argv[1], 'w'), ensure_ascii=False)
