import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { catalog, detail, publicPrice } from "../app/events.ts";
import { readCatalogFilters, catalogQuery } from "../features/catalog-filters/query.ts";

test("Обе границы передают только существующие календарные даты", () => {
  for (const key of ["from", "to"]) {
    for (const value of ["2000-02-29", "2024-02-29", "2025-12-31"]) {
      assert.equal(catalogQuery(readCatalogFilters({ [key]: value })), `?${key}=${value}`);
    }
    for (const value of ["1900-02-29", "2025-02-29", "2024-04-31", "2024-13-01", "2024-2-9"]) {
      assert.equal(catalogQuery(readCatalogFilters({ [key]: value, q: "test" })), "?q=test");
    }
  }
});

test("Каталог и карточка принимают старый ответ и безопасно отклоняют повреждённый", async (t) => {
  const previous = process.env.API_BASE_URL;
  process.env.API_BASE_URL = "http://catalog.test";
  t.after(() => {
    if (previous === undefined) delete process.env.API_BASE_URL;
    else process.env.API_BASE_URL = previous;
  });
  const [event] = JSON.parse(
    await readFile(new URL("../../../infra/source/events.json", import.meta.url)),
  );
  let item = event;
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(url.endsWith("/events") ? [event, item] : item),
  );
  assert.deepEqual(await catalog(), [event, event]);
  assert.deepEqual(await detail(event.id), event);
  for (const fields of [
    { title: {} },
    { timezone: "Bad/Zone" },
    { startsAt: "2025-02-29T10:00:00Z" },
    { registrationOpensAt: "вчера" },
    { program: null },
    { speakers: [{}] },
    { fallbackFields: 1 },
    { filterValues: { city: [] } },
    { price: 42 },
  ]) {
    item = { ...event, ...fields };
    assert.equal(await catalog(), null);
    assert.equal(await detail(event.id), null);
  }
});

test("Цена в расписании сохраняет копейки у больших сумм", () => {
  assert.match(publicPrice("9007199254740993.0100", "en", "schedule"), /9,007,199,254,740,993\.01/);
  assert.equal(publicPrice("000.00", "ru", "schedule"), "Бесплатно");
});
