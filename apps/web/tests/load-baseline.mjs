#!/usr/bin/env node

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

export function localUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Нужен локальный HTTP-адрес без учётных данных и параметров");
  }
  return url;
}

function summarize(items) {
  const durations = items.map((i) => i.durationMs).sort((a, b) => a - b);
  const percentile = (p) => durations[Math.ceil(durations.length * p) - 1] ?? null;
  return {
    requests: items.length,
    statuses: Object.fromEntries(
      Object.entries(Object.groupBy(items, (i) => i.status ?? "нет ответа")).map(
        ([status, rows]) => [status, rows.length],
      ),
    ),
    errors: items.filter((i) => i.error !== null).length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  };
}

async function sample(project) {
  const docker = async (args) => (await exec("docker", args, { timeout: 5000 })).stdout.trim();
  const ids = await docker(["ps", "-q", "--filter", `label=com.docker.compose.project=${project}`]);
  if (!ids) throw new Error("Нет контейнеров проекта");
  const output = await docker([
    "stats",
    "--no-stream",
    "--format",
    "{{json .}}",
    ...ids.split(/\s+/),
  ]);
  return output.split("\n").map((line) => {
    const { Name: name, CPUPerc: cpuPercent, MemUsage: memoryUsage } = JSON.parse(line);
    return { name, cpuPercent, memoryUsage };
  });
}

export async function run(env, accounts, collect = sample) {
  const visitorCount = Number(env.LOAD_VISITORS ?? 20);
  const durationMs = Number(env.LOAD_DURATION_MS ?? 10000);
  const apiShare = Number(env.LOAD_API_SHARE ?? 0.7);
  if (
    env.LOAD_ISOLATED !== "1" ||
    !Number.isInteger(visitorCount) ||
    visitorCount < 2 ||
    visitorCount > 5000 ||
    (visitorCount === 5000 && env.LOAD_DEDICATED_SLOT !== "1") ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    durationMs > 180000 ||
    !(apiShare > 0 && apiShare < 1) ||
    !/^[\w-]+$/.test(env.LOAD_EVENT_ID ?? "")
  ) {
    throw new Error("Проверьте изоляцию, выделенный слот и профиль нагрузки");
  }
  if (
    !Array.isArray(accounts) ||
    accounts.length < 2 ||
    accounts.length > visitorCount ||
    accounts.length % 2 ||
    accounts.some((a) => !a?.token || !a.email) ||
    new Set(accounts.map((a) => a.email.toLowerCase())).size !== accounts.length ||
    new Set(accounts.map((a) => a.token)).size !== accounts.length
  ) {
    throw new Error("Нужны пары различных тестовых аккаунтов с полями email и token");
  }
  const api = localUrl(env.LOAD_API_URL);
  const web = localUrl(env.LOAD_WEB_URL);
  const event = env.LOAD_EVENT_ID;
  const urls = {
    "api-events": api.href,
    "web-catalog": web.href,
    availability: new URL(`/api/events/${event}/availability`, web).href,
    registration: `${api.href.replace(/\/$/, "")}/${event}/registrations`,
  };
  const plan = [];
  for (let i = 0; i < visitorCount; i++) {
    const at = (i * durationMs) / visitorCount;
    const readApi = Math.floor((i + 1) * apiShare) > Math.floor(i * apiShare);
    plan.push({ visitor: i, kind: readApi ? "api-events" : "web-catalog", at });
    if (!readApi) {
      for (const delay of [100, 2100])
        plan.push({ visitor: i, kind: "availability", at: at + delay });
    }
  }
  for (let n = 0; n < accounts.length; n += 2) {
    const first = Math.floor((n * visitorCount) / accounts.length);
    const at = ((first + 1) * durationMs) / visitorCount + 100;
    for (const offset of [0, 1]) {
      plan.push({
        visitor: first + offset,
        kind: "registration",
        at,
        account: accounts[n + offset],
      });
    }
  }
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const now = () => performance.now() - start;
  const resources = [];
  const stop = new AbortController();
  const sampling = (async () => {
    while (env.LOAD_COMPOSE_PROJECT && !stop.signal.aborted) {
      const fromMs = now();
      try {
        const containers = await collect(env.LOAD_COMPOSE_PROJECT);
        resources.push({ fromMs, toMs: now(), containers });
      } catch {
        resources.push({ fromMs, toMs: now(), error: "Не получена статистика проекта Docker" });
      }
      await sleep(1000, null, { signal: stop.signal }).catch(() => {});
    }
  })();
  const results = await Promise.all(
    plan.map(async ({ visitor, kind, at, account }) => {
      await sleep(Math.max(0, at - now()));
      const startedMs = now();
      const row = { visitor, kind, plannedMs: at, startedMs, status: null, error: null };
      try {
        const response = await fetch(urls[kind], {
          redirect: "manual",
          signal: AbortSignal.timeout(10000),
          ...(account && {
            method: "POST",
            headers: {
              Authorization: `Bearer ${account.token}`,
              "Content-Type": "application/json",
              "Idempotency-Key": randomUUID(),
            },
            body: JSON.stringify({
              participants: [{ name: "Тест", email: account.email, mode: "hall" }],
            }),
          }),
        });
        row.status = response.status;
        const text = await response.text();
        row.durationMs = now() - startedMs;
        row.bodyComplete = true;
        const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (account && row.status === 409 && JSON.parse(text).error === "insufficient") {
          row.outcome = "insufficient";
        } else if (row.status !== 200) row.error = "http";
        else if (account) {
          const { groupId, status } = JSON.parse(text);
          if (
            status !== "confirmed" ||
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(groupId)
          )
            row.error = "payload";
          else Object.assign(row, { outcome: status, groupId });
        } else if (kind === "availability") {
          const { remaining } = JSON.parse(text);
          if (!Number.isInteger(remaining) || remaining < 0) row.error = "payload";
          else row.remaining = remaining;
        } else if (kind === "api-events") {
          const events = JSON.parse(text);
          if (
            mime !== "application/json" ||
            !Array.isArray(events) ||
            !events.some(
              (item) => item?.id === event && typeof item.title === "string" && item.title.trim(),
            )
          ) {
            row.error = "payload";
          }
        } else {
          const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(text)?.[1];
          const link = new RegExp(`<a\\b[^>]*\\shref=["']/events/${event}(?:\\?[^"']*)?["']`, "i");
          if (mime !== "text/html" || !main || !link.test(main)) row.error = "payload";
        }
      } catch {
        row.error = row.status === null ? "transport" : row.bodyComplete ? "payload" : "body";
      }
      row.durationMs ??= now() - startedMs;
      return row;
    }),
  );
  const elapsedMs = now();
  stop.abort();
  await sampling;
  return {
    startedAt,
    monotonicStartMs: start,
    elapsedMs,
    durationMs,
    visitorCount,
    urls,
    profile: {
      apiShare,
      registrationAccounts: accounts.length,
      pollOffsetsMs: [100, 2100],
      composeProject: env.LOAD_COMPOSE_PROJECT ?? null,
    },
    summary: summarize(results),
    byKind: Object.fromEntries(
      Object.entries(Object.groupBy(results, (r) => r.kind)).map(([kind, rows]) => [
        kind,
        summarize(rows),
      ]),
    ),
    resources,
    results,
    limitations: [
      "Процентили включают все попытки до конца тела или ошибки, без задержки отправки.",
      "Ответы оформления не заменяют сверку занятых мест. Опрос HTTP не измеряет обновление открытого браузера или доставку изменения CMS.",
      "Профиль не задаёт согласованных критериев Q-009.",
    ],
  };
}

if (import.meta.main) {
  const accounts = JSON.parse(await readFile(process.env.LOAD_ACCOUNTS_FILE, "utf8"));
  const report = await run(process.env, accounts);
  const path = process.env.LOAD_OUTPUT ?? "artifacts/load-baseline.json";
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.summary));
}
