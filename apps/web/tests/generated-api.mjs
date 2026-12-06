import assert from "node:assert/strict";
import test from "node:test";
import { availability, catalog, detail } from "../app/events.ts";
import {
  cancelRegistration,
  createPaidCheckout,
  listAccountEvents,
  loginBrowser,
} from "../lib/generated/clients/index.ts";
import { browserConfig } from "../lib/transport.ts";

test("Каталог передаёт фильтры и язык, различает удалённую карточку и неизвестный остаток", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.cache, "no-store");
    const target = new URL(url);
    if (target.pathname.endsWith("/events")) {
      assert.deepEqual(Object.fromEntries(target.searchParams), {
        q: "Зал & город",
        theme: "Печать",
        lang: "en",
        sort: "start",
      });
      return Response.json([]);
    }
    if (target.pathname.endsWith("/availability")) return Response.json({ remaining: -1 });
    if (target.pathname.endsWith("/broken"))
      return new Response("{", { headers: { "Content-Type": "application/json" } });
    return Response.json({}, { status: target.pathname.endsWith("/old") ? 410 : 404 });
  });
  const previous = process.env.API_BASE_URL;
  process.env.API_BASE_URL = "http://internal.test";
  try {
    assert.deepEqual(await catalog({ q: "Зал & город", theme: "Печать", sort: "start" }, "en"), []);
    assert.equal(await detail("old"), "gone");
    assert.equal(await detail("unknown"), "missing");
    assert.equal(await detail("broken"), null);
    assert.deepEqual(await availability("old"), { status: 200, remaining: null });
  } finally {
    if (previous === undefined) delete process.env.API_BASE_URL;
    else process.env.API_BASE_URL = previous;
  }
});

test("Оформление сохраняет тело, ключ, статус и заголовки при ручном повторе", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.get("Idempotency-Key"), "same");
    assert.equal(init.headers.get("X-Request-ID"), "order");
    calls.push([url, init.method, init.body, init.headers.get("Idempotency-Key")]);
    if (calls.length === 1) throw Error("Нет ответа");
    return Response.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "42" } },
    );
  });
  const send = () =>
    createPaidCheckout(
      "event",
      { participants: [{ name: "Анна", email: "one@example.invalid", mode: "hall" }] },
      { "Idempotency-Key": "same" },
      {
        ...browserConfig("https://api.test", AbortSignal.timeout(1000)),
        headers: { "X-Request-ID": "order" },
      },
    );
  await assert.rejects(send, /Нет ответа/);
  assert.equal(calls.length, 1);
  const response = await send();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "42");
  assert.deepEqual(await response.json(), { error: "rate_limited" });
  assert.deepEqual(calls[0], calls[1]);
});

test("Кабинет передаёт отмену запроса, сохраняет пустые ответы и отказ в доступе", async (t) => {
  const controller = new AbortController();
  const config = browserConfig("https://api.test", controller.signal);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.credentials, "include");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    if (url.endsWith("/me/events"))
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    if (url.endsWith("/sessions/browser")) return new Response(null, { status: 403 });
    return new Response(null, { status: 204 });
  });
  assert.equal(
    (
      await loginBrowser(
        { email: "a@example.invalid", password: "p" },
        { Origin: "https://web.test" },
        config,
      )
    ).status,
    403,
  );
  assert.equal((await cancelRegistration("x", "r", config)).body, null);
  const pending = listAccountEvents(config);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});
