const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1/me/events`;
    const web = process.env.WEB_URL;
    let status = "checking";
    const methods = [];
    await page.route(url => url.href === api || url.href === `${api}/lesson`, async route => {
      methods.push(route.request().method());
      const event = { id: "lesson", title: "Встреча", startsAt: "2100-01-01T12:00:00Z", timezone: "Europe/Moscow",
        program: [], speakers: [], registrations: [],
        payments: [{ groupId: "group", status }] };
      await route.fulfill({ headers: { "access-control-allow-origin": web, "access-control-allow-credentials": "true" },
        json: route.request().url() === api ? { events: [event] } : event });
    });
    await page.goto(`${web}/me/events`);
    await page.getByText("Проверяем оплату", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Встреча" }).click();
    await page.waitForURL("**/me/events/lesson");
    await page.getByRole("heading", { name: "Встреча", level: 1 }).waitFor();
    for (const [label, next] of [["Проверяем оплату", "refunding"], ["Возврат в процессе", "refunded"], ["Оплата возвращена", null]]) {
      await page.getByText(label, { exact: true }).waitFor({ timeout: 12000 });
      assert.equal(await page.getByRole("button", { name: /оплатить/i }).count(), 0);
      assert.equal(await page.getByRole("link", { name: /оплатить|трансляции/i }).count(), 0);
      status = next;
    }
    assert(methods.every(method => method === "GET"));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
