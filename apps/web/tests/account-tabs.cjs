const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    await page.route("**/api/v1/me/events", (r) =>
      r.fulfill({
        json: {
          events: [
            {
              id: "keyboard-test",
              title: "Тестовая встреча",
              startsAt: "2028-02-29T12:00:00Z",
              timezone: "Europe/Moscow",
              city: "Москва",
            },
          ],
          historyEvents: [],
        },
      }),
    );
    await page.goto(`${process.env.WEB_URL}/me/events#history`);
    const history = page.getByRole("tab", { name: "История" });
    const current = page.getByRole("tab", { name: "Актуальные" });
    const selected = async (label, tab) => {
      await page.getByText(label, { exact: true }).waitFor();
      assert.equal(await tab.getAttribute("aria-selected"), "true");
    };
    await selected("История мероприятий пока пуста.", history);
    await current.click();
    await selected("Тестовая встреча", current);
    await page.goBack();
    await selected("История мероприятий пока пуста.", history);
    await page.goForward();
    await selected("Тестовая встреча", current);
    await current.press("ArrowRight");
    await selected("История мероприятий пока пуста.", history);
    assert.equal(new URL(page.url()).hash, "#history");
    assert.equal(await page.getByRole("tabpanel").count(), 1);
    await page.keyboard.press("Tab");
    const logout = page.getByRole("button", { name: "Выйти" });
    assert.ok(await logout.evaluate((el) => el.matches(":focus-visible")));
    await page.keyboard.press("Shift+Tab");
    assert.ok(await history.evaluate((el) => el.matches(":focus-visible")));
    await page.keyboard.press("ArrowLeft");
    assert.ok(await current.evaluate((el) => el.matches(":focus-visible")));
    await selected("Тестовая встреча", current);
    await page.keyboard.press("Tab");
    const eventLink = page.getByRole("link", { name: "Тестовая встреча" });
    assert.ok(await eventLink.evaluate((el) => el.matches(":focus-visible")));
    await page.keyboard.press("Shift+Tab");
    assert.ok(await current.evaluate((el) => el.matches(":focus-visible")));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
