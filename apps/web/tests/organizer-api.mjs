import assert from "node:assert/strict";
import test from "node:test";
import { organizerApi, OrganizerRequestError } from "../features/organizer/api/organizer-events.ts";
import { QueryClient } from "@tanstack/react-query";
import { consistentPages } from "../features/organizer/model/participants-page.ts";

test("Выгрузка с фильтром: очередь, готовность и повторная проверка при скачивании", async (t) => {
  const calls = [];
  const replies = [
    Response.json({ events: [] }),
    Response.json({ participants: [], hasMore: false }),
    Response.json({ id: "job", state: "queued" }),
    Response.json({ id: "job", state: "ready" }),
    new Response("данные"),
    new Response(null, { status: 403 }),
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
    [base, "GET"],
    [`${base}/event/participants?offset=100&includeCancelled=1`, "GET"],
    [`${base}/event/exports?includeCancelled=1`, "POST"],
    [`${base}/event/exports/job`, "GET"],
    [`${base}/event/exports/job/file`, "GET"],
    [`${base}/event/exports/job/file`, "GET"],
  ]);
});

test("Отказ задания обрабатывается так же, как отказ HTTP", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ id: "job", state: "denied" }));
  const api = organizerApi("https://api.test", new AbortController().signal);
  for (const request of [() => api.start("event", false), () => api.status("event", "job")]) {
    await assert.rejects(
      request,
      (error) => error instanceof OrganizerRequestError && error.status === 403,
    );
  }
});

test("Некорректная страница не попадает в кеш, историческая запись без даты допустима", async (t) => {
  const participant = {
    id: "00000000-0000-4000-8000-000000000001",
    email: "End%_136@Example.invalid",
    name: "Анна",
    status: "Подтверждена",
    date: null,
  };
  const replies = [
    [{ ...participant, status: "?" }],
    [{ ...participant, email: 123 }],
    [participant],
  ];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ participants: replies.shift(), hasMore: false }),
  );
  const api = organizerApi("https://api.test", new AbortController().signal);
  const client = new QueryClient();
  const query = {
    queryKey: ["participants"],
    queryFn: () => api.participants("event", 0, false),
    retry: false,
  };
  try {
    await assert.rejects(client.fetchQuery(query), { name: "ZodError" });
    await assert.rejects(client.fetchQuery(query), { name: "ZodError" });
    assert.equal(client.getQueryData(query.queryKey), undefined);
    assert.deepEqual((await client.fetchQuery(query)).participants, [participant]);
  } finally {
    client.clear();
  }
});

test("Страницы одного списка согласованы по количеству и идентификаторам", () => {
  const first = {
    participants: Array.from({ length: 100 }, (_, id) => ({ id })),
    hasMore: true,
    total: 101,
  };
  const last = { participants: [{ id: 100 }], hasMore: false, total: 101 };
  assert.ok(consistentPages([first, last]));
  for (const change of [{ total: 102 }, { participants: [] }, { participants: [{ id: 99 }] }])
    assert.equal(consistentPages([first, { ...last, ...change }]), false);
});

test("Изменение числа отменённых при том же общем числе требует перечитать страницы", () => {
  const first = {
    participants: Array.from({ length: 100 }, (_, id) => ({ id, status: "Подтверждена" })),
    total: 101,
    cancelledTotal: 0,
    hasMore: true,
  };
  const last = {
    participants: [{ id: 100, status: "Подтверждена" }],
    total: 101,
    cancelledTotal: 1,
    hasMore: false,
  };
  assert.equal(consistentPages([first, last]), false);
  assert.equal(consistentPages([{ ...first, cancelledTotal: 1 }, last]), false);
  first.participants[0].status = "Отменена";
  assert.equal(consistentPages([{ ...first, cancelledTotal: 1 }, last]), true);
});

test("Необязательный счётчик можно пропустить, но неполная промежуточная страница теряет строки", () => {
  const first = { participants: Array.from({ length: 100 }, (_, id) => ({ id })), hasMore: true };
  const last = { participants: [{ id: 100 }], hasMore: false };
  assert.ok(consistentPages([first, { ...last, cancelledTotal: 0 }]));
  assert.ok(consistentPages([{ ...first, cancelledTotal: 0 }, last]));
  assert.equal(consistentPages([{ ...first, participants: first.participants.slice(1) }]), false);
});

test("Список и CSV передают один буквальный запрос, смещение есть только у списка", async (t) => {
  const search = "Орг+%_@пример.рф";
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    urls.push(new URL(url));
    return Response.json(
      init.method === "GET" ? { participants: [], hasMore: false } : { id: "job", state: "queued" },
    );
  });
  const api = organizerApi("https://api.test", new AbortController().signal);
  await api.participants("event", 100, true, search);
  await api.start("event", true, search);
  assert.deepEqual(
    urls.map((url) => Object.fromEntries(url.searchParams)),
    [
      { offset: "100", includeCancelled: "1", q: search },
      { includeCancelled: "1", q: search },
    ],
  );
});
