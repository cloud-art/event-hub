import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core",
);

const source = JSON.parse(
  await readFile(new URL("../../../infra/source/events.json", import.meta.url)),
);
const baseEvent = source.find((event) => event.id === "city-archive");
const events = {
  paid: {
    ...baseEvent,
    id: "terms-paid",
    theme: "История",
    price: "125.50",
    registrationOpensAt: "2027-03-01T09:00:00+05:00",
  },
  free: {
    ...baseEvent,
    id: "terms-free",
    theme: null,
    price: "0.00",
    registrationOpensAt: "2027-03-01T09:00:00+05:00",
  },
  unknown: {
    ...baseEvent,
    id: "terms-unknown",
    theme: null,
    price: null,
    registrationOpensAt: null,
  },
};

const api = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (Object.values(events).some((item) => path === `/api/v1/events/${item.id}/availability`)) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ remaining: null }));
    return;
  }
  const event =
    path === "/api/v1/events"
      ? Object.values(events)
      : Object.values(events).find((item) => path === `/api/v1/events/${item.id}`);
  res.writeHead(event ? 200 : path.endsWith("/gone") ? 410 : 404, {
    "Content-Type": "application/json",
  });
  res.end(JSON.stringify(event ?? { error: "not_found" }));
});
api.listen(0, "127.0.0.1");
await once(api, "listening");

const web = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "0"],
  {
    cwd: process.env.TEST_WEB_DIR || new URL("../", import.meta.url),
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      API_BASE_URL: `http://127.0.0.1:${api.address().port}`,
    },
  },
);
const exit = once(web, "exit");
try {
  const base = await Promise.race([
    new Promise((resolve) =>
      web.stdout.on("data", (chunk) => {
        const match = chunk.toString().match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
        if (match) resolve(`http://127.0.0.1:${match[1]}`);
      }),
    ),
    exit.then(() => {
      throw Error("Сервер завершился до проверки");
    }),
    delay(15000, null, { ref: false }).then(() => {
      throw Error("Сервер не запустился");
    }),
  ]);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    for (const lang of ["ru", "en"]) {
      for (const [id, expected] of [
        ["paid", "125.50"],
        ["free", "Бесплатно"],
        ["unknown", null],
      ]) {
        const page = await browser.newPage({
          timezoneId: "Asia/Vladivostok",
          javaScriptEnabled: false,
        });
        const response = await page.goto(`${base}/events/terms-${id}?lang=${lang}`);
        assert.equal(response.status(), 200);
        assert.equal(await page.title(), `${baseEvent.title} | EventHub`);
        assert.equal(
          await page.locator("meta[property='og:description']").getAttribute("content"),
          baseEvent.description,
        );
        const terms = page.locator('[aria-label="Условия участия"], [aria-label="Event terms"]');
        if (expected) {
          await terms.waitFor();
          assert.match(
            await terms.innerText(),
            id === "paid"
              ? new RegExp(lang === "ru" ? "125,50" : "125\\.50")
              : new RegExp(lang === "ru" ? expected : "\\bFree\\b"),
          );
          assert.match(await terms.innerText(), lang === "ru" ? /1 марта 2027/ : /1 March 2027/);
        } else {
          await terms.waitFor();
          assert.doesNotMatch(
            await terms.innerText(),
            /Бесплатно|\bFree\b|Стоимость:|Price:|Запись открывается|Registration opens|₽|RUB/,
          );
        }
        assert.equal(
          await page
            .locator("main")
            .getByRole("link", { name: lang === "ru" ? "Войти" : "Sign in" })
            .count(),
          1,
        );
        assert.equal(await page.locator("form").count(), 0);
        await page.close();
      }
      const page = await browser.newPage({ javaScriptEnabled: false });
      const selection = `${base}/?lang=${lang}&city=online`;
      await page.goto(selection);
      assert.equal(page.url(), selection);
      assert.equal(await page.title(), `EventHub | ${lang === "ru" ? "Мероприятия" : "Events"}`);
      assert.match(
        await page.locator("meta[property='og:description']").getAttribute("content"),
        lang === "ru" ? /подборке/ : /selection/,
      );
      for (const [id, status] of [
        ["missing", 404],
        ["gone", 410],
      ]) {
        assert.equal((await page.goto(`${base}/events/${id}?lang=${lang}`)).status(), status);
        assert.equal(await page.locator("meta[property='og:description']").count(), 0);
        assert.ok(!(await page.content()).includes(baseEvent.description));
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log("Публичные условия для платного, бесплатного и неполного ответа проверены на RU/EN.");
} finally {
  web.kill("SIGTERM");
  await exit;
  api.close();
}
