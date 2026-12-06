const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { randomBytes } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = process.env.WEB_URL;
  const api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1`;
  const id = "print-studio";
  const card = `${web}/events/${id}?lang=ru#group`;
  const account = `${web}/me/events/${id}`;
  const ssr = process.env.CHECKOUT_SSR_FIXTURE === "1";
  const session = randomBytes(32).toString("hex");
  let fixture;
  const groupId = "8f18f26f-c38b-4574-9ad5-d28228c68e9c";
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
      expireOnRetry = false,
      checking = false,
      accountReads = 0,
      readFailure = false,
      holdState = "current",
      finalCheckout = false,
      firstPayment = false,
      gatewayVisits = 0;
    const paidCommands = [],
      freeCommands = [],
      unexpected = [];
    if (ssr) {
      const origin = new URL(process.env.ACCOUNT_API_ORIGIN);
      assert.equal(origin.hostname, "127.0.0.1");
      assert.equal(new URL(web).hostname, origin.hostname);
      const reads = [];
      fixture = createServer((req, res) => {
        const path = new URL(req.url, origin).pathname;
        const member =
          req.headers.cookie === `__Host-eventhub=${session}` && req.headers.origin === web;
        const reply = (data, status = 200) => {
          res.writeHead(status, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          res.end(JSON.stringify(data));
        };
        if (req.method !== "GET") return reply({}, 405);
        if (path === `/api/v1/events/${id}`)
          return reply({
            id,
            title: "Тестовая мастерская",
            city: "Казань",
            description: "Проверка оформления",
            venue: "Зал",
            format: "hybrid",
            timezone: "Europe/Moscow",
            startsAt: "2100-01-01T10:00:00+03:00",
            program: [],
            speakers: [],
            price: free ? "0.00" : "12.34",
          });
        if (path === `/api/v1/events/${id}/availability`) return reply({ remaining: 5 });
        if (!member) return reply({}, 401);
        reads.push(path);
        if (path === "/api/v1/me/navigation")
          return reply({ organizer: false, identity: { email: "booker@example.invalid" } });
        if (path === `/api/v1/events/${id}/registration-access`)
          return reply({
            available: true,
            format: "hybrid",
            ...(free ? {} : { kind: "paid", price: "12.34" }),
          });
        return reply({}, 404);
      });
      await new Promise((resolve, reject) =>
        fixture.once("error", reject).listen(Number(origin.port), origin.hostname, resolve),
      );
      for (const member of [false, true]) {
        const response = await fetch(card, {
          headers: member ? { Cookie: `__Host-eventhub=${session}` } : {},
        });
        assert.equal(response.status, 200);
        const html = await response.text();
        const props = JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s)[1])
          .props.pageProps;
        assert.equal(props.event.id, id);
        assert.equal(props.remaining, 5);
        assert.match(
          html.split('<script id="__NEXT_DATA__"')[0],
          member ? />Записаться</ : />Войти</,
        );
        assert.deepEqual(
          props.registration.access,
          member ? { format: "hybrid", price: "12.34" } : "guest",
        );
        assert.equal(
          props.headerSession?.identity?.email,
          member ? "booker@example.invalid" : undefined,
        );
        assert.deepEqual(
          reads.sort((left, right) => left.localeCompare(right)),
          member
            ? [
                `/api/v1/events/${id}/registration-access`,
                `/api/v1/me/events/${id}`,
                "/api/v1/me/navigation",
              ]
            : [],
        );
      }
      console.log(
        "SSR: исходный HTML гостя и заказчика, остаток, сессия и условия записи проверены.",
      );
    }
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
        return route.fulfill({
          status: 204,
          headers: {
            ...headers,
            ...(ssr
              ? {
                  "Set-Cookie": `__Host-eventhub=${session}; Secure; HttpOnly; SameSite=Lax; Path=/`,
                }
              : {}),
          },
        });
      }
      if (method === "POST" && path === `/events/${id}/paid-checkout`) {
        assert.equal(request.headers().accept, "application/vnd.eventhub.checkout+json");
        paidCommands.push({
          key: request.headers()["idempotency-key"],
          body: request.postDataJSON(),
        });
        if (firstPayment) {
          firstPayment = false;
          return reply({ groupId, status: "awaiting_payment", confirmationUrl });
        }
        if (finalCheckout) return reply({ groupId, status: finalCheckout });
        if (checking) return reply({ groupId: "group-checking", status: "checking" }, 202);
        if (paidCommands.length === 1) return reply({ error: "duplicate" }, 409);
        if (paidCommands.length === 2) return route.abort("timedout");
        if (paidCommands.length === 3) return reply({ error: "rate_limited" }, 429);
        if (paidCommands.length === 4) return reply({ error: "registration_unavailable" }, 403);
        if (paidCommands.length === 5) return reply({ error: "payment_unavailable" }, 503);
        return reply({
          groupId,
          status: "awaiting_payment",
          confirmationUrl: `${confirmationUrl}?old=1`,
        });
      }
      if (method === "GET" && path === `/me/events/${id}`) {
        accountReads++;
        if (finalCheckout === "canceled") return reply({ error: "not_found" }, 404);
        if (readFailure) return reply({}, 503);
        if (holdState === "signed-out") return reply({}, 401);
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
          holds:
            checking || finalCheckout
              ? []
              : [
                  {
                    id: holdState === "other" ? "cb94bad6-0d8c-428a-8234-aa5ca01d3cc8" : groupId,
                    status: holdState === "expired" ? "expired" : "awaiting_payment",
                    ...(firstPayment
                      ? {
                          startPayment: {
                            key: "reserved",
                            participants: [
                              { name: "Анна", email: "anna@example.invalid", mode: "hall" },
                            ],
                          },
                        }
                      : { paymentUrl: confirmationUrl }),
                    expiresAt: "2100-01-01T12:00:00Z",
                  },
                ],
          payments: [
            {
              groupId: finalCheckout ? groupId : "group-checking",
              status: finalCheckout || "checking",
              canceledSeats: [],
            },
          ],
        });
      }
      if (method === "POST" && path === `/events/${id}/registrations`) {
        freeCommands.push(request.postDataJSON());
        if (expireOnRetry)
          return freeCommands.length === 3
            ? route.abort("timedout")
            : reply({ error: "authentication_required" }, 401);
        if (freeCommands.length === 1) return reply({ error: "rate_limited" }, 429);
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
      document.querySelector('main a[href*="returnTo"]')?.href.includes("%23group"),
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
    await row(2).getByRole("combobox", { name: "Формат" }).click();
    await page.getByRole("option", { name: "Онлайн", exact: true }).click();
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
      assert.equal(
        await row(n).getByLabel("Формат").innerText(),
        mode === "hall" ? "В зале" : "Онлайн",
      );
    }
    await row(2).getByLabel("Email").fill("ivan@example.invalid");
    await Promise.all([
      page.waitForEvent("requestfailed", (r) => r.url() === `${api}/events/${id}/paid-checkout`),
      pay.click(),
    ]);
    await alert.filter({ hasText: "Подтверждение не получено" }).waitFor();
    for (const message of ["Слишком много попыток", "Запись недоступна", "Оплата недоступна"]) {
      await pay.click();
      await alert.filter({ hasText: message }).waitFor();
      assert.ok(await row(2).getByLabel("Email").isDisabled());
      assert.ok(await row(2).getByRole("combobox").isDisabled());
      assert.ok(await page.getByRole("button", { name: "Добавить участника" }).isDisabled());
    }
    await pay.click();
    await page
      .getByRole("status")
      .filter({ hasText: "Места забронированы. Участников: 2" })
      .waitFor();
    assert.equal(gatewayVisits, 0);
    readFailure = true;
    await page.getByRole("link", { name: "Перейти к оплате" }).click();
    await page.getByText("Не удалось проверить бронь. Попробуйте ещё раз.").waitFor();
    assert.equal(gatewayVisits, 0);
    assert.equal(paidCommands.length, 6);
    readFailure = false;
    const detailApi = `${api}/me/events/${id}`;
    let intercepted;
    const started = new Promise((resolve) => {
      intercepted = resolve;
    });
    await page.route(
      detailApi,
      (route) => {
        intercepted(route);
      },
      { times: 1 },
    );
    await page.getByRole("link", { name: "Перейти к оплате" }).click();
    const delayedRead = await started;
    const canceledRead = page.waitForEvent("requestfailed", (r) => r.url() === detailApi);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await delayedRead.fallback();
    await canceledRead;
    assert.equal(gatewayVisits, 0);
    await page.getByRole("link", { name: "Перейти к оплате" }).click();
    await page.waitForURL(confirmationUrl);
    assert.equal(paidCommands.length, 6);
    assert.ok(paidCommands[1].key);
    assert.notEqual(paidCommands[1].key, paidCommands[0].key);
    for (const retry of paidCommands.slice(2)) assert.deepEqual(retry, paidCommands[1]);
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
      assert.equal(paidCommands.length, 7);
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
    await fill(1, "Ольга", "first@example.invalid");
    const confirm = page.getByRole("button", { name: "Подтвердить запись" });
    await confirm.click();
    await alert.filter({ hasText: "Слишком много попыток" }).waitFor();
    await row(1).getByLabel("Email").fill("olga@example.invalid");
    await confirm.click();
    await page
      .getByRole("status")
      .filter({ hasText: "Запись подтверждена. Участников: 1" })
      .waitFor();
    assert.deepEqual(freeCommands, [
      { participants: [{ name: "Ольга", email: "first@example.invalid", mode: "hall" }] },
      { participants: [{ name: "Ольга", email: "olga@example.invalid", mode: "hall" }] },
    ]);
    assert.equal(paidCommands.length, 7);
    expireOnRetry = true;
    await page.reload();
    await page.getByRole("button", { name: "Записаться" }).click();
    await fill(1, "Ольга", "session@example.invalid");
    await confirm.click();
    await alert.filter({ hasText: "Подтверждение не получено" }).waitFor();
    await confirm.click();
    await page.locator("main").getByRole("link", { name: "Войти", exact: true }).waitFor();
    assert.equal(freeCommands.length, 4);
    checking = false;
    for (const state of ["other", "expired", "signed-out"]) {
      holdState = "current";
      await page.goto(account);
      const resume = page.getByRole("link", { name: "Перейти к оплате" });
      await resume.waitFor();
      holdState = state;
      await Promise.all([page.waitForNavigation(), resume.click()]);
      if (state === "signed-out") await page.waitForURL((u) => u.pathname === "/login");
      else assert.equal(page.url(), account);
      assert.equal(gatewayVisits, 1);
      assert.equal(paidCommands.length, 7);
    }
    free = false;
    finalCheckout = "confirmed";
    checking = false;
    holdState = "current";
    await page.goto(card);
    await page.getByRole("button", { name: "Записаться" }).click();
    await fill(1, "Мария", "maria@example.invalid");
    await pay.click();
    await page.waitForURL(account);
    assert.equal(gatewayVisits, 1);
    assert.equal(paidCommands.length, 8);
    finalCheckout = "canceled";
    await page.goto(card);
    await page.getByRole("button", { name: "Записаться" }).click();
    await fill(1, "Мария", "maria@example.invalid");
    const readsBeforeCanceled = accountReads;
    await pay.click();
    await page.getByText("Бронь отменена.", { exact: true }).waitFor();
    assert.equal(page.url(), card);
    assert.equal(accountReads, readsBeforeCanceled);
    assert.equal(await page.getByRole("link", { name: "Перейти к оплате" }).count(), 0);
    finalCheckout = false;
    firstPayment = true;
    await page.goto(account);
    await page.getByRole("link", { name: "Перейти к оплате" }).click();
    await page.waitForURL(confirmationUrl);
    assert.deepEqual(paidCommands[9], {
      key: "reserved",
      body: { participants: [{ name: "Анна", email: "anna@example.invalid", mode: "hall" }] },
    });
    assert.equal(paidCommands.length, 10);
    assert.deepEqual(unexpected, []);
    console.log(
      "Проверены платная запись, повтор после сетевой ошибки, ожидание в кабинете и бесплатная запись.",
    );
  } finally {
    if (fixture?.listening) await new Promise((resolve) => fixture.close(resolve));
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
