const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    for (const javaScriptEnabled of [false, true]) {
      for (const lang of ["ru", "en"]) {
        const en = lang === "en";
        const page = await browser.newPage({
          javaScriptEnabled,
          viewport: { width: en ? 390 : 1280, height: 900 },
        });
        const url = new URL(process.env.WEB_URL);
        url.searchParams.set("lang", lang);
        await page.goto(url.href);
        const form = page.getByRole("search");
        const city = form.getByLabel(en ? "City" : "Город", { exact: true });
        if (javaScriptEnabled) {
          await form.locator('[data-slot="select-trigger"]').waitFor();
          await city.click();
          await page.getByRole("option", { name: en ? "Online" : "Онлайн", exact: true }).click();
        } else await city.selectOption("online");
        if (en) {
          const toggle = form.locator("[aria-controls=catalog-extra-filters]");
          if (javaScriptEnabled) await toggle.press("Space");
          else await toggle.click();
        }
        const seatsLabel = en ? "Seats available in the hall" : "Есть места в зале";
        const seats = form.getByRole("checkbox", { name: seatsLabel });
        if (javaScriptEnabled) {
          const theme = form.getByRole("combobox", { name: en ? "Theme" : "Тема", exact: true });
          await theme.click();
          const find = page.getByLabel(en ? "Search themes" : "Поиск тем");
          await find.fill("zzzz");
          await page.getByText(en ? "No themes found" : "Темы не найдены").waitFor();
          await find.press("Escape");
        }
        assert.equal(await form.locator('[name="seats"]').count(), 1);
        await form.getByText(seatsLabel, { exact: true }).click();
        assert.ok(await seats.isChecked());
        const fields = () => form.evaluate((el) => [...new FormData(el)]);
        assert.deepEqual(
          (await fields()).filter(([k]) => k === "city"),
          [["city", "online"]],
        );
        assert.deepEqual(
          (await fields()).filter(([k]) => k === "seats"),
          [["seats", "1"]],
        );
        await seats.uncheck();
        assert.ok(!(await fields()).some(([k]) => k === "seats"));
        assert.equal((await fields()).filter(([k]) => k === "theme").length, 1);
        await seats.check();
        await form.getByRole("button", { name: en ? "Search" : "Найти", exact: true }).click();
        await page.waitForURL(
          (u) => u.searchParams.get("city") === "online" && u.searchParams.has("seats"),
        );
        assert.deepEqual(new URL(page.url()).searchParams.getAll("seats"), ["1"]);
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
