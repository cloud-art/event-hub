const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");
const path = require("node:path");
const fs = require("node:fs/promises");

(async () => {
  const web = process.env.WEB_URL;
  const api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1`;
  const email = `${"participant".repeat(4)}@example.invalid`;
  const event = {
    id: "print-studio",
    title: "Мастерская печатной графики",
    city: "Москва",
    venue: "Мастерская",
    description: "",
    startsAt: "2027-03-20T09:00:00Z",
    timezone: "Europe/Moscow",
    program: [],
    speakers: [],
    registrations: [{ id: "sample", email }],
    payments: [{ groupId: "sample", status: "confirmed" }],
  };
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    if (process.env.SHOTS) await fs.mkdir(process.env.SHOTS, { recursive: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route(`${api}/**`, (route) => {
      const url = new URL(route.request().url()).pathname;
      const headers = {
        "Access-Control-Allow-Origin": web,
        "Access-Control-Allow-Credentials": "true",
      };
      if (url.endsWith("/registration-access"))
        return route.fulfill({
          headers,
          json: { available: true, format: "hybrid", kind: "paid", price: "120.00" },
        });
      if (url.endsWith("/me/events")) return route.fulfill({ headers, json: { events: [event] } });
      if (url.endsWith("/me/events/print-studio")) return route.fulfill({ headers, json: event });
      if (url.endsWith("/availability")) return route.fulfill({ headers, json: { remaining: 12 } });
      return route.fulfill({ headers, status: 401 });
    });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      for (const [name, url] of [
        ["login", "/login?returnTo=%2Fevents%2Fprint-studio"],
        ["registration", "/events/print-studio"],
        ["account", "/me/events"],
        ["account-detail", "/me/events/print-studio"],
      ]) {
        await page.goto(web + url);
        await page.waitForFunction(() => window.next?.router?.isReady);
        if (name === "registration") {
          const trigger = page.getByRole("button", { name: "Записаться" });
          await trigger.click();
          await page.keyboard.press("Escape");
          assert.ok(await trigger.evaluate((el) => el === document.activeElement));
          await trigger.click();
          await page.getByRole("button", { name: "Добавить участника" }).click();
        }
        if (name === "account") await page.getByRole("link", { name: event.title }).waitFor();
        if (name === "account-detail")
          await page.getByRole("button", { name: "Отменить запись" }).click();
        const control =
          name === "login"
            ? page.getByLabel("Email")
            : name === "registration"
              ? page.getByLabel("Имя", { exact: true }).last()
              : name === "account"
                ? page.getByRole("link", { name: event.title })
                : page.getByRole("button", { name: "Оставить запись" });
        await page.keyboard.press("Tab");
        await control.focus();
        assert.ok(
          await control.evaluate(
            (el) =>
              el.matches(":focus-visible") &&
              (getComputedStyle(el).outlineStyle !== "none" ||
                getComputedStyle(el).boxShadow !== "none"),
          ),
          name,
        );
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${name} ${width}px`,
        );
        if (process.env.SHOTS)
          await page.screenshot({
            fullPage: true,
            path: path.join(process.env.SHOTS, `${name}-${width}.png`),
          });
      }
    }
    console.log("Поля, действия и кабинет проверены при 320, 390 и 1280 px.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
