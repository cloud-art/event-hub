const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1/me/events`;
    const web = process.env.WEB_URL;
    let status = "checking";
    let canceledSeats = [];
    const methods = [];
    await page.route(
      (url) => url.href === api || url.href === `${api}/lesson`,
      async (route) => {
        methods.push(route.request().method());
        const event = {
          id: "lesson",
          title: "Встреча",
          startsAt: "2100-01-01T12:00:00Z",
          timezone: "Europe/Moscow",
          program: [],
          speakers: [],
          registrations:
            status === "confirmed" ? [{ id: "active", email: "active@example.invalid" }] : [],
          payments: [{ groupId: "group", status, canceledSeats }],
        };
        await route.fulfill({
          headers: {
            "access-control-allow-origin": web,
            "access-control-allow-credentials": "true",
          },
          json: route.request().url() === api ? { events: [event] } : event,
        });
      },
    );
    await page.goto(`${web}/me/events`);
    await page.getByText("Проверяем оплату", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Встреча" }).click();
    await page.waitForURL("**/me/events/lesson");
    await page.getByRole("heading", { name: "Встреча", level: 1 }).waitFor();
    if (process.env.SHOTS) {
      await page.getByText("Проверяем оплату", { exact: true }).waitFor();
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.screenshot({ fullPage: true, path: `${process.env.SHOTS}/paid-${width}.png` });
      }
    }
    for (const [label, next] of [
      ["Проверяем оплату", "refunding"],
      ["Возврат в процессе", "refunded"],
      ["Оплата возвращена", null],
    ]) {
      await page.getByText(label, { exact: true }).waitFor({ timeout: 12000 });
      assert.equal(await page.getByRole("button", { name: /оплатить/i }).count(), 0);
      assert.equal(await page.getByRole("link", { name: /оплатить|трансляции/i }).count(), 0);
      status = next;
    }
    status = "confirmed";
    canceledSeats = [
      { email: "one@example.invalid", status: "refunding" },
      { email: "two@example.invalid", status: "no_refund" },
    ];
    await page.reload();
    await page
      .getByText("one@example.invalid: Возврат за место в процессе", { exact: true })
      .waitFor();
    await page
      .getByText("two@example.invalid: Запись отменена без возврата", { exact: true })
      .waitFor();
    await page.getByText("Запись подтверждена", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Отменить запись" }).count(), 1);
    canceledSeats[0].status = "refunded";
    await page
      .getByText("one@example.invalid: Стоимость места возвращена", { exact: true })
      .waitFor({ timeout: 12000 });
    await page.getByText("active@example.invalid", { exact: true }).waitFor();
    assert.equal(await page.getByText("Оплата возвращена", { exact: true }).count(), 0);
    await page.getByRole("main").getByRole("link", { name: "Мои мероприятия" }).click();
    await page
      .getByText("one@example.invalid: Стоимость места возвращена", { exact: true })
      .waitFor();
    assert(methods.every((method) => method === "GET"));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
