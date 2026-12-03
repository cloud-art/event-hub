#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const visitorCount = Number(process.env.LOAD_VISITORS ?? 5000);
const durationMs = Number(process.env.LOAD_DURATION_MS ?? 180000);
const apiShare = Number(process.env.LOAD_API_SHARE ?? 0.7);
const apiUrl = process.env.LOAD_API_URL ?? "http://127.0.0.1:8080/api/v1/events";
const webUrl = process.env.LOAD_WEB_URL ?? "http://127.0.0.1:3000/";
const outputPath = process.env.LOAD_OUTPUT ?? "artifacts/load-baseline.json";
const composeProject = process.env.LOAD_COMPOSE_PROJECT ?? "";

if (!Number.isInteger(visitorCount) || visitorCount < 1) {
  throw new Error("LOAD_VISITORS должен быть положительным целым числом");
}
if (!Number.isFinite(durationMs) || durationMs <= 0) {
  throw new Error("LOAD_DURATION_MS должен быть положительным числом");
}
if (!Number.isFinite(apiShare) || apiShare < 0 || apiShare > 1) {
  throw new Error("LOAD_API_SHARE должен быть числом от 0 до 1");
}

const startedAt = new Date().toISOString();
const results = [];
const resources = [];
let resourceTimer;

function percentile(values, ratio) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

function parseMemory(value) {
  const match = /^([\d.]+)\s*(B|KiB|MiB|GiB)$/i.exec(value.trim());
  if (!match) return null;
  const factors = { b: 1, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3 };
  return Number(match[1]) * factors[match[2].toLowerCase()];
}

function sampleResources() {
  if (!composeProject) return;
  try {
    const output = execFileSync(
      "docker",
      [
        "stats",
        "--no-stream",
        "--format",
        "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}",
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    for (const line of output.trim().split("\n")) {
      const [name, cpuText, memoryText] = line.split("\t");
      if (!name || !name.startsWith(`${composeProject}-`)) continue;
      const cpu = Number.parseFloat(cpuText);
      const memory = parseMemory(memoryText?.split("/")[0] ?? "");
      resources.push({ at: new Date().toISOString(), name, cpu, memory });
    }
  } catch {
    resources.push({
      at: new Date().toISOString(),
      error: "docker stats недоступен",
    });
  }
}

async function request(kind, url) {
  const started = performance.now();
  let status = null;
  let error = null;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: "application/json,text/html" },
    });
    status = response.status;
    await response.arrayBuffer();
  } catch (reason) {
    error = reason instanceof Error ? reason.message : String(reason);
  }
  results.push({
    kind,
    status,
    error,
    durationMs: Math.round((performance.now() - started) * 100) / 100,
  });
}

const started = performance.now();
resourceTimer = setInterval(sampleResources, 1000);
sampleResources();

await Promise.all(
  Array.from({ length: visitorCount }, (_, index) => {
    const offset = (index * durationMs) / visitorCount;
    return new Promise((resolve) => {
      setTimeout(async () => {
        const useApi = index / visitorCount < apiShare;
        await request(useApi ? "api-events" : "web-catalog", useApi ? apiUrl : webUrl);
        resolve();
      }, offset);
    });
  }),
);

clearInterval(resourceTimer);
sampleResources();

const byKind = Object.groupBy(results, (result) => result.kind);
const summarize = (items) => {
  const durations = items.map((item) => item.durationMs);
  const errors = items.filter((item) => item.error !== null || item.status >= 500);
  return {
    requests: items.length,
    statuses: Object.fromEntries(
      Object.entries(Object.groupBy(items, (item) => String(item.status))).map(
        ([status, statusItems]) => [status, statusItems.length],
      ),
    ),
    errors: errors.length,
    p50Ms: percentile(durations, 0.5),
    p95Ms: percentile(durations, 0.95),
    p99Ms: percentile(durations, 0.99),
  };
};

const report = {
  startedAt,
  finishedAt: new Date().toISOString(),
  durationMs,
  elapsedMs: Math.round(performance.now() - started),
  visitorCount,
  profile: { apiShare, webShare: 1 - apiShare },
  urls: { api: apiUrl, web: webUrl },
  summary: summarize(results),
  byKind: Object.fromEntries(
    Object.entries(byKind).map(([kind, items]) => [kind, summarize(items)]),
  ),
  resources,
  limitations: [
    "Исходный замер не является критерием промышленной приёмки.",
    "Платная регистрация и выдача мест в этот сценарий не включаются без согласованного профиля и доступного API.",
  ],
};

mkdirSync(outputPath.substring(0, outputPath.lastIndexOf("/")) || ".", {
  recursive: true,
});
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
