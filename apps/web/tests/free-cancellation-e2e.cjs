const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

// Только изолированный стенд: пустая почта, открытая бесплатная запись и два места в зале.
(async () => {
  const web = "https://web.eventhub.test",
    api = "https://api.eventhub.test/api/v1";
  const event = "cancel-lesson",
    mail = "http://smtp:8025/api/v1";
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const http = ctx.request;
    const owner = `${randomUUID()}@example.invalid`,
      password = randomUUID();
    const colleagues = [1, 2].map(() => `${randomUUID()}@example.invalid`);
    const json = async (url) => {
      const response = await http.get(url);
      assert.equal(response.status(), 200);
      return response.json();
    };
    const messages = async (subject, count) => {
      for (let i = 0; i < 40; ++i) {
        const found = (await json(`${mail}/messages`)).messages.filter(
          (m) => m.Subject === subject,
        );
        assert.ok(found.length <= count, `Лишнее письмо: ${subject}`);
        if (found.length === count) return found;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error(`Не дождались писем: ${subject}`);
    };
    const remaining = async () => (await json(`${api}/events/${event}/availability`)).remaining;
    assert.equal((await json(`${mail}/messages`)).total, 0);
    assert.equal(await remaining(), 2);
    assert.equal(
      (await http.post(`${api}/accounts`, { data: { email: owner, password } })).status(),
      202,
    );
    const [verify] = await messages("Подтвердите email", 1);
    const text = (await json(`${mail}/message/${verify.ID}`)).Text;
    const token = text.match(/confirm-email#([0-9a-f]{64})/)[1];
    assert.equal(
      (await http.post(`${api}/accounts/confirm-email`, { data: { token } })).status(),
      204,
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(`${web}/login`);
    await page.getByLabel("Email").fill(owner);
    await page.getByLabel("Пароль").fill(password);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/sessions/browser") && r.status() === 204),
      page.getByRole("button", { name: "Войти", exact: true }).click(),
    ]);
    const created = await http.post(`${api}/events/${event}/registrations`, {
      headers: { Origin: web, "Idempotency-Key": randomUUID() },
      data: {
        participants: colleagues.map((email, i) => ({
          name: `Участник ${i + 1}`,
          email,
          mode: "hall",
        })),
      },
    });
    assert.equal(created.status(), 200, await created.text());
    assert.equal(await remaining(), 0);
    await messages("Запись подтверждена", 2);
    await page.goto(`${web}/me/events/${event}`);
    const row = page.getByRole("listitem").filter({ hasText: colleagues[0] });
    await row.getByRole("button", { name: "Отменить запись" }).click();
    const [cancel] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "DELETE" && r.url().includes("/registrations/"),
      ),
      page.getByRole("dialog").getByRole("button", { name: "Подтвердить отмену" }).click(),
    ]);
    assert.equal(cancel.status(), 204);
    await page.getByText("Запись отменена.", { exact: true }).waitFor();
    await page.getByText(colleagues[1], { exact: true }).waitFor();
    assert.equal(await row.count(), 0);
    assert.equal(await remaining(), 1);
    assert.equal((await http.delete(cancel.url(), { headers: { Origin: web } })).status(), 204);
    assert.equal(await remaining(), 1);
    const notices = await messages("Запись отменена", 2);
    const recipients = [];
    for (const item of notices) {
      const msg = await json(`${mail}/message/${item.ID}`);
      assert.equal(msg.To.length, 1);
      assert.ok(!msg.Cc?.length && !msg.Bcc?.length);
      assert.ok(msg.Text.includes(colleagues[0]) && !msg.Text.includes(colleagues[1]));
      recipients.push(msg.To[0].Address);
    }
    assert.deepEqual(
      recipients.sort((a, b) => a.localeCompare(b)),
      [owner, colleagues[0]].sort((a, b) => a.localeCompare(b)),
    );
    assert.equal((await json(`${mail}/messages`)).total, 5);
    console.log(
      "Отмена 204, повтор 204. Остаток: 2 → 0 → 1 → 1. Вторая запись сохранена. Два письма об отмене: участнику и заказчику.",
    );
    const oversized = {
      headers: { Origin: web, "Idempotency-Key": randomUUID() },
      data: {
        participants: [1, 2].map((i) => ({
          name: `Участник ${i}`,
          email: `${randomUUID()}@example.invalid`,
          mode: "hall",
        })),
      },
    };
    for (let attempt = 0; attempt < 2; ++attempt) {
      const refused = await http.post(`${api}/events/${event}/registrations`, oversized);
      assert.equal(refused.status(), 409);
      assert.deepEqual(await refused.json(), { error: "insufficient" });
      assert.equal(await remaining(), 1);
    }
    const personal = await http.get(`${api}/me/events/${event}`, { headers: { Origin: web } });
    assert.equal(personal.status(), 200);
    assert.deepEqual(
      (await personal.json()).registrations.map((row) => row.email),
      [colleagues[1]],
    );
    for (const { email } of oversized.data.participants) {
      const inbox = await json(`${mail}/search?query=${encodeURIComponent(`to:${email}`)}`);
      assert.equal(inbox.messages.length, 0);
    }
    console.log(
      "Группа из двух на одно место: отказ 409 при обеих отправках. Место свободно, новых записей и писем нет.",
    );
    if (process.env.RACE_BARRIER) {
      const second = await browser.newContext({ ignoreHTTPSErrors: true });
      const email = `${randomUUID()}@example.invalid`;
      const creds = { email, password: randomUUID() };
      assert.equal((await second.request.post(`${api}/accounts`, { data: creds })).status(), 202);
      const confirmation = (await messages("Подтвердите email", 2)).find(
        (m) => m.To[0].Address === email,
      );
      const body = (await json(`${mail}/message/${confirmation.ID}`)).Text;
      assert.equal(
        (
          await second.request.post(`${api}/accounts/confirm-email`, {
            data: { token: body.match(/confirm-email#([0-9a-f]{64})/)[1] },
          })
        ).status(),
        204,
      );
      assert.equal(
        (
          await second.request.post(`${api}/sessions/browser`, {
            headers: { Origin: web },
            data: creds,
          })
        ).status(),
        204,
      );
      const barrier = process.env.RACE_BARRIER;
      const applicants = [owner, email];
      const commands = [http, second.request].map((client, i) => {
        const key = randomUUID();
        return async () => {
          const response = await client.post(`${api}/events/${event}/registrations`, {
            headers: { Origin: web, "Idempotency-Key": key },
            data: { participants: [{ name: "Заказчик", email: applicants[i], mode: "hall" }] },
          });
          return [response.status(), await response.json()];
        };
      });
      assert.deepEqual(await json(`${barrier}/start`), { locked: true });
      const replies = await Promise.all(commands.map((send) => send()));
      assert.deepEqual(await json(`${barrier}/result`), { waiting: 2 });
      const winner = replies.findIndex(([status]) => status === 200);
      assert.notEqual(winner, -1);
      assert.equal(replies[winner][1].status, "confirmed");
      assert.ok(replies[winner][1].groupId);
      assert.deepEqual(replies[1 - winner], [409, { error: "insufficient" }]);
      assert.deepEqual(await Promise.all(commands.map((send) => send())), replies);
      assert.equal((await http.delete(cancel.url(), { headers: { Origin: web } })).status(), 204);
      assert.equal(await remaining(), 0);
      const booked = await messages("Запись подтверждена", 3);
      assert.deepEqual(
        booked.map((m) => m.To[0].Address).sort(),
        [...colleagues, applicants[winner]].sort(),
      );
      assert.equal((await json(`${mail}/messages`)).total, 7);
      console.log(
        "Два запроса ждали блокировку. Результаты: 200 и 409 insufficient; повторы идентичны. Остаток 0; новое подтверждение получил только победитель.",
      );
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
