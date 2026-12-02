const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const origin = process.env.WEB_URL;
    await page.route("https://organizer.invalid/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      const headers = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" };
      if (path.endsWith("/events")) return route.fulfill({ headers, json: { events: [{ id: "studio", title: "Мастерская" }] } });
      if (path.endsWith("/participants")) return route.fulfill({ headers, json: { hasMore: false,
        participants: [{ name: "Анна", email: "studio@example.invalid", status: "Подтверждена", date: "02.12" }] } });
      if (path.endsWith("/file")) return route.fulfill({ headers, status: 403, json: { error: "forbidden" } });
      return route.fulfill({ headers, json: { id: "test-job", state: path.endsWith("/exports") ? "queued" : "ready" } });
    });
    await page.goto(`${origin}/organizer/events`);
    await page.getByText("studio@example.invalid").waitFor();
    await page.getByRole("button", { name: "Подготовить CSV" }).click();
    await page.getByText("Готовим файл…").waitFor();
    await page.getByText("Файл готов.").waitFor();
    await page.getByRole("button", { name: "Скачать CSV" }).click();
    await page.getByText("Доступ закрыт.").waitFor();
    assert.equal(await page.getByText("studio@example.invalid").count(), 0);
    console.log("Кабинет: список, ожидание, готовность и отказ проверены.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
