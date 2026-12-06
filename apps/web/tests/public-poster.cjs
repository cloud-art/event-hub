const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");
const path = require("node:path");
const fs = require("node:fs/promises");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const base = process.env.WEB_URL || "http://web:3000";
  try {
    // Проверяем исходное описание ссылки без выполнения JavaScript.
    const raw = await browser.newPage({ javaScriptEnabled: false });
    for (const [url, title] of [
      ["/?lang=ru", "EventHub | Мероприятия"],
      ["/?lang=en&seats=1", "EventHub | Events"],
      ["/events/print-studio?lang=en", null],
    ]) {
      assert.equal((await raw.goto(new URL(url, base).href)).status(), 200);
      const heading = await raw.locator("main h1").innerText();
      assert.equal(
        await raw.title(),
        title ?? `${heading.replace(/\s*\(in Russian\)$/, "").trim()} | EventHub`,
      );
      const description = await raw.locator("meta[name=description]").getAttribute("content");
      assert.ok(description);
      assert.equal(
        await raw.locator("meta[property='og:description']").getAttribute("content"),
        description,
      );
    }
    await raw.close();
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 900 } });
      for (const [name, url] of [
        ["catalog", "/"],
        ["detail", "/events/print-studio"],
      ]) {
        await page.goto(new URL(url, base).href);
        await page.getByRole("heading", { level: 1 }).waitFor();
        if (process.env.SHOTS) {
          await fs.mkdir(process.env.SHOTS, { recursive: true });
          await page.screenshot({
            path: path.join(process.env.SHOTS, `${name}-${width}.png`),
            fullPage: true,
          });
          if (name === "catalog") {
            const toggle = page.locator("[aria-controls=catalog-extra-filters]");
            if (await toggle.isVisible()) {
              await toggle.focus();
              await page.keyboard.press("Enter");
            }
            await page.getByRole("searchbox").focus();
            await page.screenshot({
              path: path.join(process.env.SHOTS, `filters-${width}.png`),
              fullPage: true,
            });
            if (await toggle.isVisible()) {
              await toggle.focus();
              await page.keyboard.press("Enter");
            }
          }
        }
        for (const scale of [100, 200]) {
          await page.evaluate(
            (scale) => (document.documentElement.style.fontSize = scale + "%"),
            scale,
          );
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `${name}: ${width}px, ${scale}%`,
          );
        }
        if (width === 390 && name === "catalog") {
          await page.evaluate(() => (document.documentElement.style.fontSize = "100%"));
          const toggle = page.locator("[aria-controls=catalog-extra-filters]"),
            input = page.getByRole("searchbox");
          const city = page.getByLabel("Город"),
            theme = page.getByLabel("Тема");
          assert.ok(
            (await input.isVisible()) && (await city.isVisible()) && !(await theme.isVisible()),
          );
          await toggle.focus();
          await page.keyboard.press("Enter");
          await city.click();
          await page.getByRole("option", { name: "Онлайн", exact: true }).click();
          assert.equal(await city.innerText(), "Онлайн");
          await theme.click();
          await page.getByRole("option", { name: "Печатная графика", exact: true }).click();
          await input.fill("архив");
          await toggle.focus();
          await page.keyboard.press("Space");
          assert.ok(
            (await input.isVisible()) && (await city.isVisible()) && !(await theme.isVisible()),
          );
          assert.equal(await city.innerText(), "Онлайн");
          await page.keyboard.press("Enter");
          assert.equal(await input.inputValue(), "архив");
          assert.equal(await theme.innerText(), "Печатная графика");
          assert.equal(new URL(page.url()).search, "");
          await page
            .locator(".catalog h4 a")
            .first()
            .evaluate((el) => {
              el.textContent = "Междисциплинарная программа городской мастерской ".repeat(6);
            });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await toggle.focus();
          await page.keyboard.press("Space");
          await page.getByRole("button", { name: "Найти" }).click();
          await page.waitForURL((url) => url.searchParams.get("q") === "архив");
          const selection = new URL(page.url());
          assert.equal(selection.searchParams.get("city"), "online");
          assert.equal(selection.searchParams.get("theme"), "Печатная графика");
          await page.reload();
          assert.equal(await input.inputValue(), "архив");
          assert.equal(await page.locator("[name=city]").inputValue(), "online");
          await toggle.click();
          assert.equal(await theme.innerText(), "Печатная графика");
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
