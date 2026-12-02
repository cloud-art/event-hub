import assert from "node:assert/strict";
import test from "node:test";
import { organizerApi, OrganizerRequestError } from "../features/organizer/api/organizer-events.ts";

test("Выгрузка с фильтром: очередь, готовность и повторная проверка при скачивании", async t => {
  const calls = [];
  const replies = [
    Response.json({ events: [] }), Response.json({ participants: [], hasMore: false }),
    Response.json({ id: "job", state: "queued" }), Response.json({ id: "job", state: "ready" }),
    new Response("данные"), new Response(null, { status: 403 }),
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.credentials, "include");
    assert.equal(init.cache, "no-store");
    calls.push([new URL(url).pathname + new URL(url).search, init.method]);
    return replies.shift();
  });
  const api = organizerApi("https://api.test", new AbortController().signal);
  await api.events();
  await api.participants("event", 100, true);
  assert.equal((await api.start("event", true)).state, "queued");
  assert.equal((await api.status("event", "job")).state, "ready");
  assert.equal(await (await api.file("event", "job")).text(), "данные");
  await assert.rejects(api.file("event", "job"), { status: 403 });
  const base = "/api/v1/organizer/events";
  assert.deepEqual(calls, [
    [base, "GET"], [`${base}/event/participants?offset=100&includeCancelled=1`, "GET"],
    [`${base}/event/exports?includeCancelled=1`, "POST"], [`${base}/event/exports/job`, "GET"],
    [`${base}/event/exports/job/file`, "GET"], [`${base}/event/exports/job/file`, "GET"],
  ]);
});

test("Отказ задания обрабатывается так же, как отказ HTTP", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ id: "job", state: "denied" }));
  const api = organizerApi("https://api.test", new AbortController().signal);
  for (const request of [() => api.start("event", false), () => api.status("event", "job")]) {
    await assert.rejects(request, error => error instanceof OrganizerRequestError && error.status === 403);
  }
});
