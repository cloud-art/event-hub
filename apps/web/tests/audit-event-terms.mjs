import assert from "node:assert/strict";
import test from "node:test";
import { publicPrice, startTime } from "../app/events.ts";
import { eventStamp, eventZone } from "../lib/event-stamp.ts";

for (const lang of ["ru", "en"]) {
  test(`Цена публичной карточки без округления (${lang})`, () => {
    const expected = new Intl.NumberFormat(lang === "ru" ? "ru-RU" : "en-GB", {
      style: "currency",
      currency: "RUB",
    });
    const prefix = lang === "ru" ? "Стоимость: " : "Price: ";
    for (const price of ["125.000", "125.00"])
      assert.equal(publicPrice(price, lang), prefix + expected.format(125));
    assert.equal(publicPrice("125.01000", lang), prefix + expected.format(125.01));
    for (const price of ["0", "0.000"])
      assert.equal(publicPrice(price, lang), lang === "ru" ? "Бесплатно" : "Free");
    for (const price of ["125.001", null, undefined]) assert.equal(publicPrice(price, lang), null);
  });

  test(`Основное время онлайн и в зале на границе суток (${lang})`, () => {
    for (const [format, zone, clock, day] of [
      ["online", "Europe/Moscow", "17:15", lang === "ru" ? "1 марта" : "1 March"],
      ["onsite", "Asia/Vladivostok", "00:15", lang === "ru" ? "2 марта" : "2 March"],
    ]) {
      const event = { format, timezone: "Asia/Vladivostok", startsAt: "2027-03-02T00:15:00+10:00" };
      assert.equal(eventZone(event), zone);
      for (const label of [
        startTime(event, lang),
        eventStamp(event.startsAt, eventZone(event), lang, " · "),
      ]) {
        assert.ok(label.includes(clock) && label.includes(day), label);
      }
    }
  });
}
