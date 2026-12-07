const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const card = "https://web.eventhub.test/events/print-studio";
    const endpoint = "https://api.eventhub.test/api/v1/events/print-studio";
    for (const [email, staff] of [
      ["ordinary@example.invalid", false],
      ["early@staff.invalid", true],
    ]) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      try {
        const page = await context.newPage();
        await page.goto(card);
        await page.locator("main").getByRole("link", { name: "Войти", exact: true }).click();
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Пароль").fill(process.env.TEST_PASSWORD);
        const access = page.waitForResponse(
          (r) => r.url() === endpoint + "/registration-access" && r.request().method() === "GET",
        );
        await page.getByRole("button", { name: "Войти", exact: true }).click();
        await page.waitForURL(card);
        const response = await access;
        assert.equal(response.status(), staff ? 200 : 403);
        const available = await page.evaluate(async (url) => {
          const r = await fetch(url + "/registration-access", {
            credentials: "include",
            cache: "no-store",
          });
          return [r.status, (await r.json()).available];
        }, endpoint);
        assert.deepEqual(available, [staff ? 200 : 403, staff]);
        const form = page.getByRole("heading", { name: "Платная запись" });
        if (staff) {
          await page.getByRole("button", { name: "Записаться" }).click();
          await form.waitFor();
          await page.getByRole("button", { name: "Добавить участника" }).click();
          await page.getByRole("group", { name: "Участник 2" }).waitFor();
        } else {
          assert.equal(await page.getByRole("button", { name: "Записаться" }).count(), 0);
          assert.equal(await form.count(), 0);
          const denied = await page.evaluate(async (url) => {
            const r = await fetch(url + "/paid-checkout", {
              method: "POST",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": "early-access-check",
              },
              body: JSON.stringify({
                participants: [{ name: "Тест", email: "demo@example.invalid", mode: "hall" }],
              }),
            });
            return [r.status, (await r.json()).error];
          }, endpoint);
          assert.deepEqual(denied, [403, "registration_unavailable"]);
        }
        console.log(
          staff
            ? "Сотрудник: GET 200, форма и второй участник доступны."
            : "Обычный аккаунт: GET и POST 403, формы нет.",
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
