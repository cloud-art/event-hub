import assert from "node:assert/strict";
import test from "node:test";

const base = process.env.WEB_URL;
const get = (path) =>
  fetch(new URL(path, base), { redirect: "manual", signal: AbortSignal.timeout(10000) });

test("HTML гостя содержит проверенную ссылку входа до клиентских обработчиков", async () => {
  const query = new URLSearchParams({
    lang: "en",
    returnTo: "/ru/events/print-studio?from=test#program",
  });
  for (const [path, target] of [
    ["/?lang=en&q=test", "/?lang=en&q=test"],
    ...["login", "register", "recover", "confirm-email"].map((page) => [
      `/${page}?${query}`,
      "/events/print-studio?from=test&lang=ru#program",
    ]),
  ]) {
    const response = await get(path);
    assert.equal(response.status, 200);
    const header = (await response.text()).match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0];
    const href = header?.match(/href="([^"]+)">Sign in<\/a>/)?.[1];
    assert.ok(href, path);
    assert.equal(
      new URL(href.replaceAll("&amp;", "&"), base).searchParams.get("returnTo"),
      target,
      path,
    );
  }
});

test("Общая 404 в обоих роутерах сохраняет язык, карточка оставляет свою 404", async () => {
  for (const lang of ["en", "ru"]) {
    for (const path of ["/navigation-test-missing", "/me/events/invalid/nested"]) {
      const response = await get(`${path}?lang=${lang}&sort=keep`);
      assert.equal(response.status, 404);
      const html = await response.text();
      assert.match(html, new RegExp(`<html lang="${lang}"`));
      assert.ok(
        html.includes(`<h1>${lang === "en" ? "Page not found" : "Страница не найдена"}</h1>`),
      );
      assert.ok(
        html.includes(
          `href="/?lang=${lang}">${lang === "en" ? "All events" : "Все мероприятия"}</a>`,
        ),
      );
    }
  }
  const card = await get("/events/navigation-test-missing?lang=en&sort=keep");
  assert.equal(card.status, 404);
  assert.match(await card.text(), />Event not found<\/h1>/);
});

test("Редиректы каталога, старой карточки и исключения proxy", async () => {
  const tracking = "a".repeat(2050);
  for (const [path, destination] of [
    ["/?sort=old&lang=en", "/?lang=en"],
    ["/en/events/print-studio?sort=keep", "/events/print-studio?sort=keep&lang=en"],
    [
      `/ru/events/print-studio?utm_content=${tracking}&lang=en`,
      `/events/print-studio?utm_content=${tracking}&lang=ru`,
    ],
  ]) {
    const r = await get(path);
    assert.equal(r.status, 307);
    assert.equal(new URL(r.headers.get("location"), base).href, new URL(destination, base).href);
  }
  for (const path of ["/api/navigation-test-missing", "/navigation-test-missing.css"]) {
    const r = await get(`${path}?sort=keep&lang=en`);
    assert.equal(r.status, 404);
    assert.doesNotMatch(await r.text(), /<html lang="en"/);
  }
});
