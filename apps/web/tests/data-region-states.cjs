const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const root = process.env.WEB_URL;
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.route("**/api/v1/organizer/events**", (r) =>
        r.fulfill({
          json: r.request().url().includes("/participants")
            ? { participants: [], hasMore: false }
            : { events: [{ id: "studio", title: "Студия" }] },
        }),
      );
      await page.goto(`${root}/organizer/events`);
      const table = page.getByRole("table");
      const empty = table.getByRole("status").filter({ hasText: "Участников нет." });
      await empty.waitFor();
      const centered = await empty.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const a = range.getBoundingClientRect();
        const b = el.closest("table").getBoundingClientRect();
        return Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 1;
      });
      assert.ok(centered);
      assert.equal(await table.locator("svg").count(), 0);
      await page.close();
    }
    const account = await browser.newPage();
    await account.route("**/api/v1/me/events", (r) =>
      r.fulfill({
        json: {
          events: [
            {
              id: "example",
              title: "Мероприятие",
              startsAt: "2028-02-01T10:00:00Z",
              timezone: "Europe/Moscow",
              city: "Москва",
              isBooker: true,
              isParticipant: false,
              payments: [{ groupId: "one", status: "checking" }],
            },
          ],
          historyEvents: [],
        },
      }),
    );
    await account.goto(root + "/me/events");
    await account.locator('[data-slot="badge"]').filter({ hasText: "Проверяем оплату" }).waitFor();
    await account.unroute("**/api/v1/me/events");
    await account.route("**/api/v1/me/events", (r) => r.fulfill({ status: 403, json: {} }));
    await account.reload();
    await account.getByRole("alert").filter({ hasText: "Нет доступа." }).waitFor();
    assert.equal(
      await account.locator('main [data-slot="badge"], main [data-slot="empty"]').count(),
      0,
    );
    await account.close();
    const html = await browser.newPage({ javaScriptEnabled: false, reducedMotion: "reduce" });
    for (const path of ["/me/events", "/me/events/example"]) {
      await html.goto(root + path);
      const pending = html.locator("main [aria-busy=true]");
      const skeleton = pending.locator('[data-slot="skeleton"]').first();
      await skeleton.waitFor();
      assert.equal(await skeleton.evaluate((el) => getComputedStyle(el).animationName), "none");
      await pending.getByRole("status").locator("svg").waitFor();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
