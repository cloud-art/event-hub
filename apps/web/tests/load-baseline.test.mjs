import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { run } from "./load-baseline.mjs";

const accounts = ["fixture-secret-one", "fixture-secret-two"].map((token) => ({
  token,
  email: `${token}@example.invalid`,
}));
const env = {
  LOAD_ISOLATED: "1",
  LOAD_VISITORS: "6",
  LOAD_DURATION_MS: "600",
  LOAD_API_SHARE: ".5",
  LOAD_EVENT_ID: "test",
};

test("Ограничения проверяются до отправки запросов", async () => {
  for (const override of [{ LOAD_ISOLATED: "" }, { LOAD_VISITORS: "5000" }]) {
    await assert.rejects(run({ ...env, ...override }, accounts), /изоляцию/);
  }
  await assert.rejects(
    run({ ...env, LOAD_API_URL: "https://example.invalid" }, accounts),
    /локальный/,
  );
});

test("Смешанный профиль, полное тело и независимый сбор ресурсов", { timeout: 8000 }, async (t) => {
  const calls = [];
  const keys = new Set();
  let resourceReady;
  const gate = new Promise((resolve) => {
    resourceReady = resolve;
  });
  const server = createServer(async (req, res) => {
    calls.push(req.url);
    resourceReady();
    res.setHeader("Content-Type", req.url === "/" ? "text/html" : "application/json");
    if (req.url === "/" && calls.filter((url) => url === "/").length === 1) {
      res.writeHead(200, { "Content-Length": "50" });
      res.write("x");
      setTimeout(() => res.destroy(), 20);
    } else if (req.url === "/api/v1/events/test/registrations") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const {
        participants: [participant],
      } = JSON.parse(body);
      const account = accounts.find((a) => a.email === participant.email);
      assert.equal(req.method, "POST");
      assert.equal(req.headers.authorization, `Bearer ${account.token}`);
      keys.add(req.headers["idempotency-key"]);
      if (keys.size === 1)
        res.end(
          JSON.stringify({ status: "confirmed", groupId: "00000000-0000-4000-8000-000000000001" }),
        );
      else {
        res.statusCode = 409;
        res.end('{"error":"insufficient"}');
      }
    } else if (req.url === "/") {
      res.end(
        calls.filter((url) => url === "/").length === 2
          ? "<main></main>"
          : '<main><a href="/events/test">Тест</a></main>',
      );
    } else if (req.url.endsWith("/availability")) res.end('{"remaining":0}');
    else
      res.end(
        calls.filter((url) => url === req.url).length === 1 ? "" : '[{"id":"test","title":"Тест"}]',
      );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const report = await run(
    {
      ...env,
      LOAD_WEB_URL: base,
      LOAD_API_URL: `${base}/api/v1/events`,
      LOAD_COMPOSE_PROJECT: "fixture",
    },
    accounts,
    async () => {
      await gate;
      return [];
    },
  );
  assert.deepEqual(
    calls.filter((url) => url === "/" || url === "/api/v1/events"),
    Array.from({ length: 6 }, (_, i) => (i % 2 ? "/api/v1/events" : "/")),
  );
  assert.ok(calls.indexOf("/api/events/test/availability") < calls.lastIndexOf("/"));
  assert.ok(calls.indexOf("/api/v1/events/test/registrations") < calls.lastIndexOf("/"));
  assert.equal(report.summary.requests, 14);
  assert.equal(report.summary.errors, 3);
  assert.equal(report.byKind["api-events"].errors, 1);
  assert.equal(report.byKind["web-catalog"].errors, 2);
  assert.equal(report.results.filter((r) => r.status === 200 && r.error === "payload").length, 2);
  for (const { token } of accounts) assert.ok(!JSON.stringify(report).includes(token));
  assert.equal(report.byKind["web-catalog"].statuses["200"], 3);
  const failure = report.results.find((r) => r.error);
  assert.deepEqual([failure.kind, failure.status, failure.error], ["web-catalog", 200, "body"]);
  const race = report.results.filter((r) => r.kind === "registration");
  assert.equal(race[0].plannedMs, race[1].plannedMs);
  assert.deepEqual(
    race.map((r) => r.outcome).sort((a, b) => a.localeCompare(b)),
    ["confirmed", "insufficient"],
  );
  assert.equal(keys.size, 2);
  assert.deepEqual(
    report.results.filter((r) => r.kind === "availability").map((r) => r.remaining),
    [0, 0, 0, 0, 0, 0],
  );
  assert.ok(report.resources.length > 0);
  const times = report.results.map((r) => r.durationMs).sort((a, b) => a - b);
  assert.equal(report.summary.p50Ms, times[6]);
  assert.equal(report.summary.p95Ms, times[13]);
});
