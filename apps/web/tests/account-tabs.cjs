const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    await page.route("**/api/v1/me/events", (r) =>
      r.fulfill({ json: { events: [], historyEvents: [] } }),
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
    await selected("У вас пока нет мероприятий.", current);
    await page.goBack();
    await selected("История мероприятий пока пуста.", history);
    await page.goForward();
    await selected("У вас пока нет мероприятий.", current);
    await current.press("ArrowRight");
    await selected("История мероприятий пока пуста.", history);
    assert.equal(new URL(page.url()).hash, "#history");
    assert.equal(await page.getByRole("tabpanel").count(), 1);
    await page.keyboard.press("Tab");
    const panel = page.getByRole("tabpanel");
    assert.ok(await panel.evaluate((el) => el.matches(":focus-visible")));
    assert.equal(await panel.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
    assert.equal(await history.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
