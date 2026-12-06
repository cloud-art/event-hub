import assert from "node:assert/strict";
import test from "node:test";
import { assess, profile } from "./load-handoff.mjs";

test("Допуск требует отдельного стенда и 500 разных аккаунтов; параметры пика фиксированы", () => {
  const accounts = Array.from({ length: 500 }, (_, i) => ({
    email: `${i}@example.invalid`,
    token: i.toString(16).padStart(64, "0"),
  }));
  const env = {
    LOAD_DEDICATED_SLOT: "1",
    LOAD_ISOLATED: "1",
    LOAD_EVENT_ID: "test",
    LOAD_COMPOSE_PROJECT: "fixture",
    LOAD_API_URL: "http://127.0.0.1/api/v1/events",
    LOAD_WEB_URL: "http://127.0.0.1",
    LOAD_VISITORS: "6",
  };
  assert.equal(profile(env, accounts).LOAD_VISITORS, "5000");
  assert.throws(() => profile({ ...env, LOAD_DEDICATED_SLOT: "" }, accounts));
  assert.throws(() => profile({ ...env, LOAD_WEB_URL: "http://example.org" }, accounts));
  assert.throws(() => profile(env, accounts.slice(1)));
  assert.throws(() => profile(env, accounts.with(0, { ...accounts[0], token: accounts[1].token })));
});

test("Ответы, группы БД, ресурсы, окно старта и обновление вкладки оцениваются независимо", () => {
  const groups = Array.from({ length: 100 }, (_, i) => String(i).padStart(3, "0"));
  const report = {
    monotonicStartMs: 200,
    summary: { errors: 0 },
    resources: [{ containers: [{}] }],
    results: [
      ...Array.from({ length: 5000 }, () => ({ kind: "api-events", startedMs: 1 })),
      ...groups.map((groupId) => ({
        kind: "registration",
        outcome: "confirmed",
        groupId,
        startedMs: 2,
        durationMs: 3,
      })),
      ...Array.from({ length: 400 }, () => ({ kind: "registration", outcome: "insufficient" })),
    ],
  };
  const after = { seats: 100, capacity: 100, registrations: 100, groups, assignedGroups: groups };
  const samples = [{ remaining: 0, ms: 5205 }];
  const evaluate = () => assess(report, after, samples);
  assert.ok(evaluate().passed);
  samples[0].ms++;
  assert.equal(evaluate().checks.tab, false);
  samples.length = 0;
  assert.equal(evaluate().delaysMs[0], null);
  report.results[0].startedMs = 180000;
  report.results.pop();
  report.resources.length = 0;
  after.groups = groups.with(99, "999");
  assert.deepEqual(evaluate().checks, {
    visitors: false,
    responses: false,
    inventory: false,
    tab: false,
    resources: false,
  });
});
