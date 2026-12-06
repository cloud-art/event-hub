import assert from "node:assert/strict";
import test from "node:test";
import { cardReturnPath } from "../features/login/model/return-path.ts";

test("Локальная ссылка сохраняет язык, query и разрешённое действие", () => {
  const id = "726f4ea3-2422-4578-812c-cb5ea29ddd59";
  for (const path of [
    `/me/events/lesson?lang=en&from=mail#cancel=${id}`,
    `/me/events/lesson?lang=ru#withdraw=${id}`,
  ])
    assert.equal(cardReturnPath(path), path);
  for (const path of [
    "https://other.invalid",
    "//other.invalid/events/lesson",
    "/me/events/lesson#cancel=bad",
    `/events/lesson#withdraw=${id}`,
    `/me/events#cancel=${id}`,
    `/me/events/lesson#cancel=${id}&withdraw=${id}`,
  ])
    assert.equal(cardReturnPath(path), "/");
});

test("Старый путь карточки заменяет язык и сохраняет контекст возврата", () => {
  for (const lang of ["en", "ru"]) {
    assert.equal(
      cardReturnPath(`/${lang}/events/lesson/?from=mail&lang=x&lang=y&from=list#program`),
      `/events/lesson?from=mail&lang=${lang}&from=list#program`,
    );
    for (const suffix of ["/more", "#token=secret", "#withdraw=bad", "/../admin"])
      assert.equal(cardReturnPath(`/${lang}/events/lesson${suffix}`), "/");
  }
});

test("Управляющие символы, пробел и обратная косая черта запрещены и внутри query", () => {
  for (const code of [...Array.from({ length: 33 }, (_, i) => i), 92, 127]) {
    assert.equal(cardReturnPath(`/me/events?q=a${String.fromCharCode(code)}b`), "/");
  }
  assert.equal(cardReturnPath("/me/events?q=a%20b"), "/me/events?q=a%20b");
});
