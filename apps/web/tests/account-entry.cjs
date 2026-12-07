const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = process.env.WEB_URL;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    let status = 503;
    await page.route("**/api/accounts", (route) => route.fulfill({ status, json: {} }));
    for (const [lang, width] of [
      ["ru", 320],
      ["en", 390],
      ["ru", 1280],
    ]) {
      status = 503;
      const target = `/events/print-studio?lang=${lang}#group`;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${web}/login?${new URLSearchParams({ lang, returnTo: target })}`);
      const context = page.locator("main aside");
      const event = await context.textContent();
      assert.ok(event.trim());
      await page.locator('main a[href^="/register?"]').click();
      await page.waitForFunction(() => window.next?.router?.isReady);
      assert.equal(await context.textContent(), event);
      assert.equal(await page.locator("html").getAttribute("lang"), lang);
      assert.equal(
        await page
          // С мероприятием ссылка возврата называется «К мероприятию» (features/login/ui/account-entry.tsx).
          .getByRole("link", {
            name: lang === "en" ? "Back" : "К мероприятию",
            exact: true,
          })
          .getAttribute("href"),
        target,
      );
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByLabel("Email").fill("entry@example.invalid");
      await page.locator('[name="password"]').fill("example-password");
      await page.locator('button[type="submit"]').click();
      await page.locator("main [role=alert]").waitFor();
      assert.equal(await page.getByLabel("Email").inputValue(), "entry@example.invalid");
      status = 202;
      await page.locator('button[type="submit"]').click();
      await page.locator("main [role=status]").waitFor();
      await page.locator('main a[href^="/login?"]').click();
      assert.equal(new URL(page.url()).searchParams.get("returnTo"), target);
    }
    await page.goto(`${web}/register?lang=en`);
    assert.equal(await page.locator("main aside").count(), 0);
    await page.getByLabel("Email").waitFor();
    console.log(
      "Проверены регистрация с мероприятием и без него, RU/EN, возврат, ошибка и принятие запроса.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
