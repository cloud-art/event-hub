import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { localUrl, run } from "./load-baseline.mjs";

export function profile(env, accounts) {
  if (
    env.LOAD_DEDICATED_SLOT !== "1" ||
    env.LOAD_ISOLATED !== "1" ||
    !/^[\w-]+$/.test(env.LOAD_EVENT_ID ?? "") ||
    !/^[\w-]+$/.test(env.LOAD_COMPOSE_PROJECT ?? "")
  ) {
    throw Error("Нужны отдельный стенд, выделенный слот, событие и Compose-проект");
  }
  localUrl(env.LOAD_WEB_URL);
  localUrl(env.LOAD_API_URL);
  if (
    !Array.isArray(accounts) ||
    accounts.length !== 500 ||
    accounts.some(
      (a) => !/^[^\s@]+@[^\s@]+$/.test(a?.email ?? "") || !/^[a-f0-9]{64}$/.test(a?.token ?? ""),
    ) ||
    new Set(accounts.map((a) => a.email.toLowerCase())).size !== 500 ||
    new Set(accounts.map((a) => a.token)).size !== 500
  )
    throw Error("Нужны 500 разных тестовых аккаунтов и токенов");
  return { ...env, LOAD_VISITORS: "5000", LOAD_DURATION_MS: "180000", LOAD_API_SHARE: "0.7" };
}

async function inventory(event) {
  // Идентификатор заранее ограничен буквами, цифрами, дефисом и подчёркиванием.
  const sql = `SELECT json_build_object('capacity',(content->>'hallCapacity')::int,
    'open',free_registration_open(published,content,statement_timestamp()) AND NOT withdrawn,
    'seats',(SELECT count(*) FROM seat_allocations WHERE event_id=e.id),
    'assignedGroups',ARRAY(SELECT allocation_key FROM seat_allocations
      WHERE event_id=e.id AND mode='hall' AND expires_at IS NULL ORDER BY allocation_key COLLATE "C"),
    'registrations',(SELECT count(*) FROM registrations r JOIN registration_groups g ON r.group_id=g.id WHERE g.event_id=e.id),
    'groups',ARRAY(SELECT id FROM registration_groups WHERE event_id=e.id ORDER BY id))
    FROM events e WHERE id='${event}'`;
  const { stdout } = await promisify(execFile)(
    "psql",
    ["-XAtw", "-v", "ON_ERROR_STOP=1", "-c", sql],
    { timeout: 5000 },
  );
  return JSON.parse(stdout);
}

async function checkSessions(accounts) {
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const pairs = accounts.map((a) => `('${hash(a.token)}','${hash(a.email)}')`);
  const sql = `SELECT count(DISTINCT a.id) FROM (VALUES ${pairs.join(",")}) t(token_hash,email_hash)
    JOIN account_sessions s ON s.access_hash=t.token_hash JOIN accounts a ON a.id=s.account_id
    WHERE encode(sha256(convert_to(a.email,'UTF8')),'hex')=t.email_hash AND a.verified_at IS NOT NULL
    AND s.client='token' AND s.access_until>now()+interval '4 minutes' AND s.expires_at>now()+interval '4 minutes'`;
  const { stdout } = await promisify(execFile)(
    "psql",
    ["-XAtw", "-v", "ON_ERROR_STOP=1", "-c", sql],
    { timeout: 5000 },
  );
  if (stdout.trim() !== "500")
    throw Error("Не все 500 аккаунтов подтверждены и имеют действующий токен на время прогона");
}

export function assess(report, after, samples) {
  const registrations = report.results.filter((r) => r.kind === "registration");
  const wins = registrations
    .filter((r) => r.outcome === "confirmed")
    .sort((a, b) => a.startedMs + a.durationMs - (b.startedMs + b.durationMs));
  const reads = report.results.filter((r) => ["web-catalog", "api-events"].includes(r.kind));
  const delays = wins.map((r, i) => {
    const visible = samples.find((s) => s.remaining <= 99 - i);
    return visible
      ? Math.max(0, visible.ms - report.monotonicStartMs - r.startedMs - r.durationMs)
      : null;
  });
  const groups = wins.map((r) => r.groupId).sort();
  const checks = {
    visitors: reads.length === 5000 && reads.every((r) => r.startedMs < 180000),
    responses:
      report.summary.errors === 0 &&
      registrations.length === 500 &&
      wins.length === 100 &&
      registrations.filter((r) => r.outcome === "insufficient").length === 400,
    inventory:
      after.capacity === 100 &&
      after.seats === 100 &&
      after.registrations === 100 &&
      new Set(groups).size === 100 &&
      JSON.stringify(groups) === JSON.stringify(after.groups) &&
      JSON.stringify(groups) === JSON.stringify(after.assignedGroups),
    tab: delays.length === 100 && delays.every((ms) => ms !== null && ms <= 5000),
    resources:
      report.resources.length > 0 && report.resources.every((s) => s.containers?.length > 0),
  };
  return { passed: Object.values(checks).every(Boolean), checks, delaysMs: delays };
}

if (import.meta.main) {
  const accounts = JSON.parse(await readFile(process.env.LOAD_ACCOUNTS_FILE, "utf8"));
  const env = profile(process.env, accounts);
  await checkSessions(accounts);
  const before = await inventory(env.LOAD_EVENT_ID);
  if (
    !before.open ||
    before.capacity !== 100 ||
    before.seats ||
    before.groups.length ||
    before.registrations
  ) {
    throw Error("Нужно новое бесплатное событие с открытой записью на 100 мест");
  }
  const { chromium } = createRequire(import.meta.url)("playwright-core");
  const browser = env.LOAD_BROWSER_WS
    ? await chromium.connect(env.LOAD_BROWSER_WS, { timeout: 10000 })
    : await chromium.launch({ executablePath: env.LOAD_CHROMIUM });
  try {
    const page = await browser.newPage();
    const samples = [];
    await page.exposeFunction("recordBalance", (remaining) =>
      samples.push({ remaining, ms: performance.now() }),
    );
    await page.goto(
      new URL(
        `/events/${env.LOAD_EVENT_ID}`,
        env.LOAD_BROWSER_WS ? "http://web:3000" : env.LOAD_WEB_URL,
      ).href,
    );
    await page.getByText("Зал: свободных мест: 100", { exact: true }).waitFor({ timeout: 5000 });
    await page.evaluate(() => {
      let previous;
      function record() {
        const text = document.querySelector('p[aria-live="polite"]')?.innerText;
        const match = /^Зал: свободных мест: (\d+)$/.exec(text);
        const count = match ? Number(match[1]) : text === "Зал: Нет свободных мест" ? 0 : null;
        if (count !== null && count !== previous) window.recordBalance(count);
        previous = count;
      }
      new MutationObserver(record).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      record();
    });
    const report = await run(env, accounts);
    // После последнего ответа оставляем наблюдателю полное окно обновления.
    await page
      .getByText("Зал: Нет свободных мест", { exact: true })
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    const after = await inventory(env.LOAD_EVENT_ID);
    const result = assess(report, after, samples);
    const path = env.LOAD_OUTPUT ?? "artifacts/load-handoff.json";
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify({ report, before, after, samples, result }), {
      flag: "wx",
    });
    console.log(path, result.checks);
    if (!result.passed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
