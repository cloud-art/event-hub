const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = process.env.WEB_URL;
  const api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1`;
  const id = "print-studio";
  const card = `${web}/events/${id}?lang=ru#group`;
  const account = `${web}/me/events/${id}`;
  const confirmationUrl = `${process.env.GATEWAY_PUBLIC_ORIGIN || "https://gateway.invalid"}/pay/23a85c3c-3abb-471a-839f-f1fd3355f6db`;
  const headers = {
    "Access-Control-Allow-Origin": web,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Idempotency-Key",
  };
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    let signedIn = false,
      free = false,
      checking = false,
      accountReads = 0,
      gatewayVisits = 0;
    const paidCommands = [],
      freeCommands = [],
      unexpected = [];
    await page.route(`${api}/**`, (route) => {
      const request = route.request();
      const path = request.url().slice(api.length);
      const method = request.method();
      const reply = (json, status = 200) => route.fulfill({ json, status, headers });
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (method === "GET" && path === `/events/${id}/availability`) return reply({ remaining: 5 });
      if (method === "GET" && path === "/me/navigation")
        return signedIn ? reply({ organizer: false }) : reply({}, 401);
      if (method === "GET" && path === `/events/${id}/registration-access`) {
        if (!signedIn) return reply({ error: "authentication_required" }, 401);
        return reply(
          free
            ? { available: true, format: "hybrid" }
            : { available: true, format: "hybrid", kind: "paid", price: "12.34" },
        );
      }
      if (method === "POST" && path === "/sessions/browser") {
        signedIn = true;
        return route.fulfill({ status: 204, headers });
      }
      if (method === "POST" && path === `/events/${id}/paid-checkout`) {
        paidCommands.push({
          key: request.headers()["idempotency-key"],
          body: request.postDataJSON(),
        });
        if (checking) return reply({ groupId: "group-checking", status: "checking" }, 202);
        if (paidCommands.length === 1) return reply({ error: "duplicate" }, 409);
        if (paidCommands.length === 2) return route.abort("timedout");
        return reply({ groupId: "group-paid", status: "awaiting_payment", confirmationUrl });
      }
      if (method === "GET" && path === `/me/events/${id}`) {
        accountReads++;
        return reply({
          id,
          title: "Встреча",
          startsAt: "2100-01-01T12:00:00Z",
          timezone: "Europe/Moscow",
          isBooker: true,
          isParticipant: false,
          registrations: [],
          program: [],
          speakers: [],
          payments: [{ groupId: "group-checking", status: "checking", canceledSeats: [] }],
        });
      }
      if (method === "POST" && path === `/events/${id}/registrations`) {
        freeCommands.push(request.postDataJSON());
        return reply({ groupId: "group-free", status: "confirmed" });
      }
      unexpected.push(`${method} ${path}`);
      return route.abort();
    });
    await page.route(confirmationUrl, (route) => {
      gatewayVisits++;
      return route.fulfill({ contentType: "text/html", body: "<title>Оплата</title>" });
    });

    await page.goto(card);
    await page.waitForFunction(() =>
      document.querySelector('a[href*="returnTo"]')?.href.includes("%23group"),
    );
    await page.locator("main").getByRole("link", { name: "Войти", exact: true }).click();
    await page.getByLabel("Email").fill("booker@example.invalid");
    await page.getByLabel("Пароль").fill("тест");
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await page.waitForURL(card);
    await page.getByRole("button", { name: "Записаться" }).click();
    await page.getByRole("heading", { name: "Платная запись" }).waitFor();
    await page.getByText(/Итого:\s*12[,.]34/).waitFor();
    await page.getByRole("button", { name: "Добавить участника" }).click();
    await page.getByText(/Итого:\s*24[,.]68/).waitFor();
    const row = (n) => page.getByRole("group", { name: `Участник ${n}`, exact: true });
    const fill = async (n, name, email) => {
      await row(n).getByLabel("Имя").fill(name);
      await row(n).getByLabel("Email").fill(email);
    };
    const pay = page.getByRole("button", { name: "Забронировать группу" });
    await fill(1, "Анна", "anna@example.invalid");
    await fill(2, "Иван", "occupied@example.invalid");
    await row(2).getByLabel("Формат").selectOption("online");
    await pay.click();
    const alert = page.locator("form").getByRole("alert");
    await alert.waitFor();
    assert.equal(paidCommands.length, 1);
    for (const [n, name, email, mode] of [
      [1, "Анна", "anna@example.invalid", "hall"],
      [2, "Иван", "occupied@example.invalid", "online"],
    ]) {
      assert.equal(await row(n).getByLabel("Имя").inputValue(), name);
      assert.equal(await row(n).getByLabel("Email").inputValue(), email);
      assert.equal(await row(n).getByLabel("Формат").inputValue(), mode);
    }
    await row(2).getByLabel("Email").fill("ivan@example.invalid");
    await Promise.all([
      page.waitForEvent("requestfailed", (r) => r.url() === `${api}/events/${id}/paid-checkout`),
      pay.click(),
    ]);
    await alert.waitFor();
    await pay.click();
    await page
      .getByRole("status")
      .filter({ hasText: "Места забронированы. Участников: 2" })
      .waitFor();
    assert.equal(gatewayVisits, 0);
    await page.getByRole("link", { name: "Перейти к оплате" }).click();
    await page.waitForURL(confirmationUrl);
    assert.equal(paidCommands.length, 3);
    assert.ok(paidCommands[1].key);
    assert.notEqual(paidCommands[1].key, paidCommands[0].key);
    assert.deepEqual(paidCommands[2], paidCommands[1]);
    assert.deepEqual(paidCommands[2].body, {
      participants: [
        { name: "Анна", email: "anna@example.invalid", mode: "hall" },
        { name: "Иван", email: "ivan@example.invalid", mode: "online" },
      ],
    });

    checking = true;
    await page.goto(card);
    await page.getByRole("button", { name: "Записаться" }).click();
    await fill(1, "Мария", "maria@example.invalid");
    await pay.click();
    await page.waitForURL(account);
    const waitForChecking = async () => {
      await page.getByText("Проверяем оплату", { exact: true }).waitFor();
      for (const role of ["button", "link"])
        assert.equal(await page.getByRole(role, { name: /оплатить|перейти к оплате/i }).count(), 0);
      assert.equal(paidCommands.length, 4);
      assert.equal(gatewayVisits, 1);
    };
    await waitForChecking();
    const readsBeforeReload = accountReads;
    await page.reload();
    await waitForChecking();
    assert.ok(accountReads > readsBeforeReload);

    free = true;
    await page.goto(card);
    await page.getByRole("button", { name: "Записаться" }).click();
    await page.getByRole("heading", { name: "Бесплатная запись" }).waitFor();
    assert.equal(await pay.count(), 0);
    await fill(1, "Ольга", "olga@example.invalid");
    await page.getByRole("button", { name: "Подтвердить запись" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Запись подтверждена. Участников: 1" })
      .waitFor();
    assert.deepEqual(freeCommands, [
      { participants: [{ name: "Ольга", email: "olga@example.invalid", mode: "hall" }] },
    ]);
    assert.equal(paidCommands.length, 4);
    assert.deepEqual(unexpected, []);
    console.log(
      "Проверены платная запись, повтор после сетевой ошибки, ожидание в кабинете и бесплатная запись.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
