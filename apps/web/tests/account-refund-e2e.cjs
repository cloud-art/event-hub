const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  assert.equal(process.env.ISOLATED_REFUND_TEST, "1");
  const web = "https://web.eventhub.test",
    gateway = "http://gateway:8080",
    mail = "http://smtp:8025/api/v1/messages";
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
    });
    const get = async (url) => {
      const response = await ctx.request.get(url);
      assert.equal(response.status(), 200);
      return response.json();
    };
    const initial = await get(`${gateway}/_admin/state`);
    const ids = Object.keys(initial.payments);
    assert.equal(ids.length, 1);
    assert.equal(Object.keys(initial.refunds).length, 0);
    assert.equal((await get(mail)).total, 0);
    const page = await ctx.newPage();
    await page.goto(`${web}/login`);
    await page.getByLabel("Email").fill("payer@example.invalid");
    await page.getByLabel("Пароль").fill(process.env.E2E_PAYER_PASSWORD);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/sessions/browser") && r.status() === 204),
      page.getByRole("button", { name: "Войти", exact: true }).click(),
    ]);
    await page.goto(`${web}/me/events`);
    await page.getByText("Проверяем оплату", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Проверка возврата" }).click();
    await page.waitForURL("**/me/events/paid-lesson");
    const status = async (label, timeout = 15000) => {
      await page.getByText(label, { exact: true }).waitFor({ timeout });
      assert.equal(await page.getByRole("button", { name: /оплатить/i }).count(), 0);
      assert.equal(await page.getByRole("link", { name: /оплатить/i }).count(), 0);
    };
    await status("Проверяем оплату");
    const chaos = await ctx.request.put(`${gateway}/_admin/chaos`, {
      data: { timeout_rate: 1, timeout_commit_rate: 1 },
    });
    assert.equal(chaos.status(), 200);
    const checkout = await ctx.newPage();
    await checkout.goto(`${gateway}/pay/${ids[0]}`);
    await checkout.getByRole("button", { name: "Оплатить", exact: true }).click();
    await checkout.getByText("Оплата прошла. Можно закрыть страницу.").waitFor();
    await checkout.close();
    await status("Возврат в процессе");
    assert.equal((await get(mail)).total, 0);
    console.log(
      "Оплата на странице шлюза прошла; кабинет показывает незавершённый возврат, писем пока нет.",
    );
    await status("Оплата возвращена", 85000);
    const final = await get(`${gateway}/_admin/state`);
    assert.deepEqual(Object.keys(final.payments), ids);
    assert.equal(final.payments[ids[0]].refunded, 510);
    assert.deepEqual(
      Object.values(final.refunds).map((r) => [r.payment_id, r.amount]),
      [[ids[0], 510]],
    );
    const deliveries = (await get(`${gateway}/_admin/deliveries`)).filter(
      (d) => d.event === "payment.succeeded",
    );
    assert.deepEqual(deliveries.map((d) => d.copy).sort(), ["duplicate", "original"]);
    assert(deliveries.every((d) => d.status === 204));
    const inbox = await get(mail);
    assert.equal(inbox.total, 1);
    assert.equal(inbox.messages[0].Subject, "Оплата возвращена");
    assert.deepEqual(
      inbox.messages[0].To.map((r) => r.Address),
      ["payer@example.invalid"],
    );
    console.log(
      "Один платёж, один возврат 5,10 руб., две доставки уведомления по HTTP 204 и одно письмо плательщику.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
