const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = "https://web.eventhub.test",
    api = "https://api.eventhub.test/api/v1";
  const { EVENT_ID, EVENT_FORMAT, ACCOUNT_FILE } = process.env;
  assert.ok(EVENT_ID, "Укажите EVENT_ID открытого бесплатного мероприятия");
  assert.ok(
    ["onsite", "hybrid", "online"].includes(EVENT_FORMAT),
    "Укажите EVENT_FORMAT: onsite, hybrid или online",
  );
  const path = `/events/${encodeURIComponent(EVENT_ID)}`;
  const event = `${api}${path}`,
    mail = "http://mailpit:8025/api/v1";
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
    });
    const http = ctx.request;
    const remaining = async () => {
      const response = await http.get(`${event}/availability`);
      assert.equal(response.status(), 200, "Остаток мест недоступен");
      const data = await response.json();
      return data.remaining;
    };
    const initial = await remaining();
    if (EVENT_FORMAT === "online") assert.equal(initial, null);
    else {
      const minimum = EVENT_FORMAT === "onsite" ? 11 : 1;
      assert.ok(
        Number.isInteger(initial) && initial >= minimum,
        `Нужно свободных мест в зале: ${minimum}`,
      );
    }
    const account = ACCOUNT_FILE
      ? JSON.parse(require("node:fs").readFileSync(ACCOUNT_FILE, "utf8"))
      : { email: `${randomUUID()}@example.invalid`, password: randomUUID() };
    if (!ACCOUNT_FILE) {
      assert.equal((await http.post(`${api}/accounts`, { data: account })).status(), 202);
      let message;
      const deadline = Date.now() + 120_000;
      while (!message && Date.now() < deadline) {
        const search = await http.get(`${mail}/search`, {
          params: { query: `to:${account.email}` },
        });
        assert.equal(search.status(), 200);
        const { messages } = await search.json();
        message = messages.find(
          (m) =>
            m.Subject === "Подтвердите email" && m.To.some((to) => to.Address === account.email),
        );
        if (!message) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      assert.ok(message, "Не получено письмо подтверждения");
      const { Text } = await (await http.get(`${mail}/message/${message.ID}`)).json();
      const token = Text.match(/confirm-email#([0-9a-f]{64})/)[1];
      assert.equal(
        (await http.post(`${api}/accounts/confirm-email`, { data: { token } })).status(),
        204,
      );
    }
    assert.equal(
      (
        await http.post(`${api}/sessions/browser`, { headers: { Origin: web }, data: account })
      ).status(),
      204,
    );
    const access = await http.get(`${event}/registration-access`, { headers: { Origin: web } });
    assert.equal(access.status(), 200);
    const details = await access.json();
    assert.equal(details.available, true, "Бесплатная запись должна быть открыта для заказчика");
    assert.equal(details.format, EVENT_FORMAT);
    assert.equal(details.kind, undefined, "Платная карточка не подходит");
    const participants = Array.from({ length: 9 }, (_, i) => ({
      name: `Участник ${i + 1}`,
      email: i === 0 ? account.email : `${randomUUID()}@example.invalid`,
      mode: EVENT_FORMAT === "onsite" ? "hall" : "online",
    }));
    assert.equal(
      (
        await http.post(`${event}/registrations`, {
          headers: { Origin: web, "Idempotency-Key": randomUUID() },
          data: { participants },
        })
      ).status(),
      200,
    );
    const afterNine = EVENT_FORMAT === "onsite" ? initial - 9 : initial;
    assert.equal(await remaining(), afterNine);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${web}${path}`);
    await page.getByRole("button", { name: "Записаться" }).click();
    await page.getByRole("checkbox", { name: "Я участвую" }).uncheck();
    await page.getByRole("button", { name: "Добавить участника" }).click();
    const row = (i) => page.getByRole("group", { name: `Участник ${i}`, exact: true });
    const newEmails = [randomUUID(), randomUUID()].map((id) => `${id}@example.invalid`);
    for (const [i, address] of newEmails.entries()) {
      await row(i + 1)
        .getByLabel("Имя")
        .fill(`Коллега ${i + 1}`);
      await row(i + 1)
        .getByLabel("Email")
        .fill(address);
      if (EVENT_FORMAT === "hybrid") {
        await row(i + 1)
          .getByRole("combobox", { name: "Формат" })
          .click();
        await page
          .getByRole("option", { name: i === 0 ? "В зале" : "Онлайн", exact: true })
          .click();
      }
    }
    const [rejected] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === `${event}/registrations` && r.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Подтвердить запись" }).click(),
    ]);
    assert.equal(rejected.status(), 409);
    assert.equal((await rejected.json()).error, "group_limit");
    assert.match(
      await page.locator("form").getByRole("alert").innerText(),
      /10 участников.*действующие записи и брони/,
    );
    assert.equal(await remaining(), afterNine);
    for (const [i, address] of newEmails.entries())
      assert.equal(
        await row(i + 1)
          .getByLabel("Email")
          .inputValue(),
        address,
      );
    await page.getByRole("button", { name: "Удалить участника 2" }).click();
    const [accepted] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === `${event}/registrations` && r.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Подтвердить запись" }).click(),
    ]);
    assert.equal(accepted.status(), 200);
    assert.equal((await accepted.json()).status, "confirmed");
    await page.getByText("Запись подтверждена. Участников: 1.", { exact: true }).waitFor();
    assert.equal(await remaining(), EVENT_FORMAT === "online" ? null : afterNine - 1);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
