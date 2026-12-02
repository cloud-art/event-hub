const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

// Изолированный стенд: бесплатное мероприятие quota-lesson с 20 местами и открытой записью.
(async () => {
  const web = "https://web.eventhub.test", api = "https://api.eventhub.test/api/v1";
  const event = `${api}/events/quota-lesson`, mail = "http://smtp:8025/api/v1";
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
    const http = ctx.request;
    const remaining = async () => (await (await http.get(`${event}/availability`)).json()).remaining;
    const initial = await remaining();
    assert.ok(initial >= 11, "Для проверки лимита нужны как минимум 11 свободных мест");
    const email = `${randomUUID()}@example.invalid`, password = randomUUID();
    assert.equal((await http.post(`${api}/accounts`, { data: { email, password } })).status(), 202);
    let message;
    for (let i = 0; i < 30 && !message; ++i) {
      const { messages } = await (await http.get(`${mail}/search`, { params: { query: `to:${email}` } })).json();
      message = messages.find(m => m.Subject === "Подтвердите email");
      if (!message) await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.ok(message, "Не получено письмо подтверждения");
    const { Text } = await (await http.get(`${mail}/message/${message.ID}`)).json();
    const token = Text.match(/confirm-email#([0-9a-f]{64})/)[1];
    assert.equal((await http.post(`${api}/accounts/confirm-email`, { data: { token } })).status(), 204);
    assert.equal((await http.post(`${api}/sessions/browser`, { headers: { Origin: web }, data: { email, password } })).status(), 204);
    const participants = Array.from({ length: 9 }, (_, i) => ({
      name: `Участник ${i + 1}`, email: i === 0 ? email : `${randomUUID()}@example.invalid`, mode: "hall",
    }));
    assert.equal((await http.post(`${event}/registrations`, { headers: { Origin: web, "Idempotency-Key": randomUUID() },
      data: { participants } })).status(), 200);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${web}/events/quota-lesson`);
    await page.getByRole("button", { name: "Добавить участника" }).click();
    const row = i => page.getByRole("group", { name: `Участник ${i}`, exact: true });
    const newEmails = [randomUUID(), randomUUID()].map(id => `${id}@example.invalid`);
    for (const [i, address] of newEmails.entries()) {
      await row(i + 1).getByLabel("Имя").fill(`Коллега ${i + 1}`);
      await row(i + 1).getByLabel("Email").fill(address);
    }
    const [rejected] = await Promise.all([
      page.waitForResponse(r => r.url() === `${event}/registrations` && r.request().method() === "POST"),
      page.getByRole("button", { name: "Подтвердить запись" }).click(),
    ]);
    assert.equal(rejected.status(), 409);
    assert.equal((await rejected.json()).error, "group_limit");
    assert.match(await page.locator("form").getByRole("alert").innerText(), /10 участников.*действующие записи и брони/);
    assert.equal(await remaining(), initial - 9);
    for (const [i, address] of newEmails.entries()) assert.equal(await row(i + 1).getByLabel("Email").inputValue(), address);
    await page.getByRole("button", { name: "Удалить участника 2" }).click();
    await page.getByRole("button", { name: "Подтвердить запись" }).click();
    await page.getByText("Запись подтверждена. Участников: 1.", { exact: true }).waitFor();
    assert.equal(await remaining(), initial - 10);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
