const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const base = process.env.WEB_URL;
    const origin = process.env.ACCOUNT_API_ORIGIN;
    const card = "/events/print-studio?lang=ru#group";
    const event = origin + "/api/v1/events/print-studio";
    const headers = {
      "Access-Control-Allow-Origin": base,
      "Access-Control-Allow-Credentials": "true",
    };
    let signedIn = false;
    const commands = [];
    await page.route(event + "/registration-access", (route) =>
      route.fulfill({
        status: signedIn ? 200 : 401,
        headers,
        json: { available: signedIn, format: "hybrid" },
      }),
    );
    await page.route(origin + "/api/v1/sessions/browser", (route) => {
      signedIn = true;
      return route.fulfill({ status: 204, headers });
    });
    await page.route(event + "/registrations", (route) => {
      commands.push({
        key: route.request().headers()["idempotency-key"],
        body: route.request().postDataJSON(),
      });
      if (commands.length === 1) return route.abort("timedout");
      if (commands.length === 2)
        return route.fulfill({ status: 422, headers, json: { error: "invalid_participants" } });
      if (commands.length === 3)
        return route.fulfill({ status: 409, headers, json: { error: "group_limit" } });
      return route.fulfill({ headers, json: { status: "confirmed", groupId: "group-test" } });
    });
    await page.goto(base + card);
    await page.locator("main").getByRole("link", { name: "Войти" }).click();
    await page.getByLabel("Email").fill("booker@example.invalid");
    await page.getByLabel("Пароль").fill("тест");
    await page.getByRole("button", { name: "Войти" }).click();
    await page.waitForURL(base + card);
    await page.getByRole("button", { name: "Записаться" }).click();
    await page.getByRole("button", { name: "Добавить участника" }).click();
    const row = (n) => page.getByRole("group", { name: "Участник " + n, exact: true });
    await row(1).getByLabel("Имя").fill("Анна");
    await row(2).getByLabel("Имя").fill("Иван");
    await row(1).getByLabel("Email").fill("anna@example.invalid");
    await row(2).getByLabel("Email").fill("ANNA@example.invalid");
    await row(2).getByRole("combobox", { name: "Формат" }).click();
    await page.getByRole("option", { name: "Онлайн", exact: true }).click();
    const submit = page.getByRole("button", { name: "Подтвердить запись" });
    await submit.click();
    await page.getByRole("alert").filter({ hasText: "Участник 2" }).waitFor();
    assert.equal(commands.length, 0);
    await row(2).getByLabel("Email").fill("ivan@example.invalid");
    await submit.click();
    await page.getByRole("alert").filter({ hasText: "Подтверждение не получено" }).waitFor();
    assert.equal(await row(1).getByLabel("Email").isDisabled(), true);
    await submit.click();
    await page.getByText("Проверьте данные участников.").waitFor();
    await row(2).getByLabel("Имя").fill("Пётр");
    await submit.click();
    await page.getByRole("alert").filter({ hasText: "10 участников" }).waitFor();
    await submit.click();
    await page
      .getByRole("status")
      .filter({ hasText: "Запись подтверждена. Участников: 2" })
      .waitFor();
    assert.equal(commands.length, 4);
    assert.equal(commands[2].body.participants[1].name, "Пётр");
    assert.deepEqual(commands[2].body, commands[3].body);
    assert.notEqual(commands[2].key, commands[3].key);
    assert.ok(commands[0].key);
    assert.deepEqual(commands[0], commands[1]);
    assert.deepEqual(commands[0].body.participants, [
      { name: "Анна", email: "anna@example.invalid", mode: "hall" },
      { name: "Иван", email: "ivan@example.invalid", mode: "online" },
    ]);
    await page.goto(process.env.TEMP_CATALOG_URL + card);
    await page.getByRole("link", { name: "Войти" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Бесплатная запись" }).count(), 0);
    console.log(
      "Возврат на карточку, два коллеги, ошибка строки, повтор команды, подтверждение и временный режим проверены.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
