const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    for (const [from, to] of [
      ["2028-02-01", "2028-02-29"],
      ["", "2031-09-17"],
    ]) {
      const early = await browser.newPage();
      let resume;
      const scripts = new Promise((resolve) => (resume = resolve));
      await early.route("**/_next/**/*.js*", async (route) => {
        await scripts;
        await route.continue();
      });
      try {
        await early.goto(process.env.WEB_URL || "http://localhost:3000", { waitUntil: "commit" });
        await early.locator("#catalog-dates button[popovertarget]").press("Enter");
        if (from) await early.locator('#catalog-dates input[name="from"]').fill(from);
        await early.locator('#catalog-dates input[name="to"]').fill(to);
      } finally {
        resume();
      }
      const hydrated = early.getByRole("dialog");
      await hydrated.locator(`[data-day="${to}"] button`).waitFor();
      assert.deepEqual(
        await hydrated
          .locator('input[type="date"]')
          .evaluateAll((fields) => fields.map((field) => field.value)),
        [from, to],
      );
      await early.close();
    }
    const legacy = await browser.newPage();
    await legacy.addInitScript(require.resolve("./without-popover-selector.cjs"));
    await legacy.goto(process.env.WEB_URL || "http://localhost:3000");
    await legacy.locator("#catalog-dates button:not([popovertarget])").press("Enter");
    await legacy.getByRole("dialog").getByRole("grid").waitFor();
    await legacy.close();
    for (const lang of ["ru", "en"]) {
      const en = lang === "en";
      for (const javaScriptEnabled of [true, false]) {
        const page = await browser.newPage({
          javaScriptEnabled,
          timezoneId: en ? "America/Los_Angeles" : "Pacific/Kiritimati",
          viewport: { width: en ? 1280 : 320, height: 900 },
        });
        const url = new URL("/", process.env.WEB_URL || "http://localhost:3000");
        url.searchParams.set("lang", lang);
        await page.goto(url.href);
        const form = page.getByRole("search");
        const values = () =>
          form.evaluate((el) => {
            const data = new FormData(el);
            return [data.getAll("from"), data.getAll("to")];
          });
        const trigger = form.locator(
          javaScriptEnabled
            ? "#catalog-dates button:not([popovertarget])"
            : "#catalog-dates button[popovertarget]",
        );
        await trigger.press("Enter");
        assert.deepEqual(await values(), [[""], [""]]);
        const from = page.getByLabel(en ? "Date from" : "Дата с", { exact: true });
        const to = page.getByLabel(en ? "Date to" : "Дата по", { exact: true });
        if (javaScriptEnabled) {
          const panel = page.getByRole("dialog", { name: en ? "Dates" : "Даты" });
          await panel.waitFor();
          assert.equal(await panel.evaluate((el) => !!el.closest("form")), false);
          const grid = panel.getByRole("grid");
          assert.equal(await grid.getByRole("gridcell", { selected: true }).count(), 0);
          // В наполненном каталоге начальный месяц содержит хотя бы одно мероприятие.
          await grid
            .getByRole("button", { name: en ? /, events$/ : /, есть мероприятия$/ })
            .first()
            .waitFor();
          const box = await panel.boundingBox();
          assert.ok(
            box.width <= 320 && box.x >= 0 && box.x + box.width <= page.viewportSize().width,
          );
          assert.equal(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
          await page.keyboard.press("Escape");
          await panel.waitFor({ state: "hidden" });
          assert.ok(await trigger.evaluate((el) => el === document.activeElement));
          await trigger.click();
          await page.getByRole("heading", { level: 1 }).click();
          await panel.waitFor({ state: "hidden" });
          await trigger.click();
          await to.fill("2028-02-29");
          assert.deepEqual(await values(), [[""], ["2028-02-29"]]);
          await panel.getByRole("button", { name: en ? "Month" : "Месяц", exact: true }).click();
          await panel.getByRole("button", { name: /^(Feb|фев)/i }).click();
          assert.deepEqual(await values(), [["2028-02-01"], ["2028-02-29"]]);
          await trigger.click();
          await panel.getByRole("button", { name: en ? "Year" : "Год", exact: true }).click();
          await panel.getByRole("button", { name: "2028", exact: true }).click();
          assert.deepEqual(await values(), [["2028-01-01"], ["2028-12-31"]]);
          await trigger.click();
          await panel.getByRole("button", { name: en ? "All dates" : "Все даты" }).click();
          assert.deepEqual(await values(), [[""], [""]]);
          await trigger.click();
          await panel.getByRole("button", { name: en ? "Dates" : "Даты", exact: true }).click();
          await grid.locator('[data-day="2028-02-29"] button').click();
          await grid.locator('[data-day="2028-02-01"] button').click();
          await panel.waitFor({ state: "hidden" });
        } else {
          await from.fill("2028-02-01");
          assert.deepEqual(await values(), [["2028-02-01"], [""]]);
          await to.fill("2028-02-29");
          await page.getByRole("heading", { level: 1 }).click();
          await from.waitFor({ state: "hidden" });
          assert.deepEqual(await values(), [["2028-02-01"], ["2028-02-29"]]);
          await trigger.press("Space");
          await from.focus();
          await page.keyboard.press("Escape");
          await from.waitFor({ state: "hidden" });
          assert.ok(await trigger.evaluate((el) => el === document.activeElement));
        }
        assert.deepEqual(await values(), [["2028-02-01"], ["2028-02-29"]]);
        await form.getByRole("button", { name: en ? "Search" : "Найти", exact: true }).click();
        await page.waitForURL((u) => u.searchParams.get("to") === "2028-02-29");
        const params = new URL(page.url()).searchParams;
        assert.deepEqual(params.getAll("from"), ["2028-02-01"]);
        assert.deepEqual(params.getAll("to"), ["2028-02-29"]);
        await page.reload();
        assert.deepEqual(await values(), [["2028-02-01"], ["2028-02-29"]]);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
