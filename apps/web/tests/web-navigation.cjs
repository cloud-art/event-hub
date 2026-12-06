const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const base = process.env.WEB_URL || "http://web:3000";
  try {
    for (const width of [320, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      for (const path of ["/?lang=en", "/events/print-studio?lang=en&from=catalog#program"]) {
        const response = await page.goto(new URL(path, base).href);
        assert.equal(response.status(), 200);
        const header = page.locator("header").first();
        const login = header.getByRole("link", { name: "Sign in", exact: true });
        await page.waitForFunction((target) => {
          const link = document.querySelector('header a[href^="/login?"]');
          return link && new URL(link.href).searchParams.get("returnTo") === target;
        }, path);
        const href = await login.getAttribute("href");
        const tab = await context.newPage();
        await tab.goto(new URL(href, base).href);
        assert.equal(
          await tab.getByRole("link", { name: "Back", exact: true }).getAttribute("href"),
          path,
        );
        await tab.close();
        await page.bringToFront();
        const links = header.getByRole("link");
        for (const link of await links.all()) {
          const box = await link.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1);
          for (
            let n = 0;
            n < 8 && !(await link.evaluate((el) => el === document.activeElement));
            n++
          ) {
            await page.keyboard.press("Tab");
          }
          assert.ok(
            await link.evaluate(
              (el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== "none",
            ),
          );
        }
        if (path.includes("/events/")) {
          await header.getByRole("link", { name: "Русский" }).click();
          await page.waitForURL(
            (u) =>
              u.searchParams.get("lang") === "ru" &&
              u.searchParams.get("from") === "catalog" &&
              u.hash === "#program",
          );
          await header.getByRole("link", { name: "English" }).click();
          await header.getByRole("link", { name: "EventHub" }).click();
          await page.waitForURL((u) => u.pathname === "/" && u.searchParams.get("lang") === "en");
        }
      }
      await context.close();
      console.log(`Шапка, обе страницы, ${width}px: OK`);
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
