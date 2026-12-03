const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");
const path = require("node:path");
const fs = require("node:fs/promises");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  const base = process.env.WEB_URL || "http://web:3000";
  try {
    // Метаданные сверены с серверным HTML до переноса каталога.
    const raw = await browser.newPage({ javaScriptEnabled: false });
    for (const [url, title] of [
      ["/?lang=ru", "EventHub | Мероприятия"], ["/?lang=en", "EventHub | Events"],
      ["/events/print-studio?lang=en", "EventHub | Events"],
    ]) {
      assert.equal((await raw.goto(new URL(url, base).href)).status(), 200);
      assert.equal(await raw.title(), title);
      assert.equal(await raw.locator("meta[name=description],meta[property^='og:'],meta[name=robots]").count(), 0);
    }
    await raw.close();
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 900 } });
      for (const [name, url] of [["catalog", "/"], ["detail", "/events/print-studio"]]) {
        await page.goto(new URL(url, base).href);
        await page.getByRole("heading", { level: 1 }).waitFor();
        if (process.env.SHOTS) {
          await fs.mkdir(process.env.SHOTS, { recursive: true });
          await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${width}.png`), fullPage: true });
          if (name === "catalog") {
            const toggle = page.locator("summary");
            if (await toggle.isVisible()) {
              await toggle.focus();
              await page.keyboard.press("Enter");
            }
            await page.getByRole("searchbox").focus();
            await page.screenshot({ path: path.join(process.env.SHOTS, `filters-${width}.png`), fullPage: true });
            if (await toggle.isVisible()) {
              await toggle.focus();
              await page.keyboard.press("Enter");
            }
          }
        }
        for (const scale of [100, 200]) {
          await page.evaluate(scale => document.documentElement.style.fontSize = scale + "%", scale);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: ${width}px, ${scale}%`);
        }
        if (width === 390 && name === "catalog") {
          await page.evaluate(() => document.documentElement.style.fontSize = "100%");
          const toggle = page.locator("summary"), input = page.getByRole("searchbox");
          await toggle.focus();
          await page.keyboard.press("Enter");
          const city = page.getByLabel("Город");
          await city.selectOption("online");
          assert.equal(await city.inputValue(), "online");
          await page.getByLabel("Тема").fill("Печатная графика");
          await input.fill("архив");
          await toggle.focus();
          await page.keyboard.press("Space");
          assert.ok(!await input.isVisible());
          await page.keyboard.press("Enter");
          assert.equal(await input.inputValue(), "архив");
          assert.equal(new URL(page.url()).search, "");
          await page.locator(".catalog h2 a").first().evaluate(el => {
            el.textContent = "Междисциплинарная программа городской мастерской ".repeat(6);
          });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
      }
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
