const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");
const path = require("node:path");

(async () => {
  const web = process.env.WEB_URL,
    api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1`;
  const id = "726f4ea3-2422-4578-812c-cb5ea29ddd59";
  const token = "e".repeat(64),
    bookerEmail = "guest@example.test";
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(7500);
    const headers = {
      "Access-Control-Allow-Origin": web,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    };
    let status, allowed, reason, withdrawal, confirmStatus, recoveryStatus;
    const commands = [];
    await page.route("**/api/accounts/confirm-email", (route) => {
      assert.equal(route.request().postDataJSON().token, token);
      return route.fulfill({ status: confirmStatus });
    });
    await page.route(`${api}/**`, (route) => {
      const req = route.request(),
        url = new URL(req.url());
      const reply = (json, status = 200) => route.fulfill({ json, status, headers });
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (url.pathname.endsWith("/me/navigation")) return reply({ organizer: false });
      if (url.pathname.endsWith("/registration-access"))
        return reply(
          reason
            ? { available: false, format: null, reason }
            : { available: true, format: "hybrid", kind: "paid", price: "125.00", bookerEmail },
        );
      if (url.pathname.endsWith("/recovery-request") || url.pathname.endsWith("/recovery-reset")) {
        commands.push(req.postDataJSON());
        return route.fulfill({ status: recoveryStatus, headers });
      }
      if (req.method() === "DELETE") {
        assert.ok(url.pathname.endsWith(`/holds/${id}`));
        commands.push(url.searchParams.get("acceptedPaidOutcome"));
        if (withdrawal === 409)
          return reply(
            {
              error: "paid_outcome_confirmation_required",
              requiredPaidOutcome: "cancel_no_refund",
            },
            409,
          );
        return route.fulfill({ status: withdrawal, headers });
      }
      if (url.pathname.endsWith("/me/events/print-studio"))
        return reply({
          title: "Студия печатной графики: второй сеанс",
          id: "print-studio",
          city: "Казань",
          venue: "Мастерская на набережной",
          startsAt: "2027-03-20T11:00:00Z",
          timezone: "Europe/Moscow",
          program: [],
          speakers: [],
          description: "",
          registrations: [
            { id: "registered", email: bookerEmail, canCancel: false },
            {
              id: "allowed",
              email: "cancel@example.test",
              canCancel: true,
              refundPolicy: withdrawal === 204 ? "none" : "full",
            },
          ],
          holds: [
            {
              id,
              status,
              canWithdraw: allowed,
              paymentUrl: "https://gateway.invalid/existing",
              amount: "125.00",
              expiresAt: "2027-03-20T10:00:00Z",
            },
          ],
          history: [{ id: "old", email: "former@example.test", status: "canceled" }],
        });
      return reply({}, 404);
    });
    for (const [lang, width] of [
      ["ru", 390],
      ["en", 1280],
    ]) {
      const en = lang === "en";
      await page.setViewportSize({ width, height: en ? 900 : 844 });
      const target = `/events/print-studio?lang=${lang}#group`;
      const query = new URLSearchParams({ lang, returnTo: target });
      const link = (name) => page.locator("main").getByRole("link", { name, exact: true });
      const button = (name) => page.locator("main").getByRole("button", { name, exact: true });
      async function switchTokenPage() {
        await page.waitForFunction(() => !location.hash);
        const language = page.getByRole("link", { name: en ? "Русский" : "English", exact: true });
        const expected = new URL(page.url());
        expected.searchParams.set("lang", en ? "ru" : "en");
        assert.equal(await language.getAttribute("href"), expected.pathname + expected.search);
        await language.click();
        await page.waitForURL(expected.href);
        assert.ok(!page.url().includes(token));
      }
      await page.goto(`${web}/login?${query}`);
      await link(en ? "Recover access" : "Восстановить доступ").click();
      await page.getByLabel("Email").fill(bookerEmail);
      recoveryStatus = 503;
      const send = button(en ? "Send link" : "Отправить ссылку");
      await send.click();
      await page.locator("main [role=alert]").waitFor();
      recoveryStatus = 202;
      await send.click();
      await page.locator("main [role=status]").waitFor();
      assert.deepEqual(commands.at(-1), { email: bookerEmail, lang, returnTo: target });
      await page.goto(`${web}/recover?${query}&step=reset#token=${token}`);
      const password = page.getByLabel(en ? "New password" : "Новый пароль");
      await password.fill("not-a-real-password");
      await switchTokenPage();
      assert.equal(
        await page.getByLabel(en ? "Новый пароль" : "New password").inputValue(),
        "not-a-real-password",
      );
      recoveryStatus = en ? 410 : 204;
      await button(en ? "Изменить пароль" : "Change password").click();
      await page.locator(en ? "main [role=alert]" : "main [role=status]").waitFor();
      assert.deepEqual(commands.at(-1), { token, password: "not-a-real-password" });
      assert.equal(
        new URL(
          await link(en ? "Вернуться ко входу" : "Return to sign in").getAttribute("href"),
          web,
        ).searchParams.get("returnTo"),
        target,
      );
      confirmStatus = en ? 400 : 204;
      await page.goto(`${web}/confirm-email?${query}#${token}`);
      await switchTokenPage();
      await button(en ? "Подтвердить email" : "Verify email").click();
      await page.locator(en ? "main [role=alert]" : "main [role=status]").waitFor();
      assert.equal(new URL(page.url()).hash, "");
      reason = "not_open_yet";
      await page.goto(web + target);
      await page
        .getByText(en ? "Registration has not opened yet." : "Запись ещё не открылась.")
        .waitFor();
      reason = null;
      await page.reload();
      await button(en ? "Register" : "Записаться").click();
      const self = page.getByRole("checkbox", { name: en ? "I am attending" : "Я участвую" });
      const dialog = page.getByRole("dialog");
      assert.ok(await self.isChecked());
      assert.equal(await dialog.getByLabel("Email").inputValue(), bookerEmail);
      await self.uncheck();
      await dialog.getByLabel("Email").fill("colleague@example.test");
      await self.check();
      assert.deepEqual(
        await dialog.getByLabel("Email").evaluateAll((nodes) => nodes.map((n) => n.value)),
        [bookerEmail, "colleague@example.test"],
      );
      await page.keyboard.press("Escape");
      status = "awaiting_payment";
      allowed = true;
      const account = `${web}/me/events/print-studio?lang=${lang}`;
      await page.goto(account);
      const pay = link(en ? "Continue to payment" : "Перейти к оплате");
      await pay.waitFor();
      assert.equal(
        await pay.getAttribute("href"),
        `/me/events/print-studio${en ? "?lang=en" : ""}`,
      );
      status = "checking";
      await pay.click();
      await page
        .getByRole("heading", { name: en ? "Payment is being checked" : "Проверяем оплату" })
        .waitFor();
      assert.equal(await pay.count(), 0);
      status = "awaiting_payment";
      await page.goto(account);
      await pay.waitFor();
      assert.equal(await button(en ? "Cancel registration" : "Отменить запись").count(), 1);
      await button(en ? "Cancel registration" : "Отменить запись").click();
      await page
        .getByText(
          en
            ? "The payer will receive a full refund for this seat."
            : "Стоимость этого места полностью вернётся плательщику.",
        )
        .waitFor();
      await page.keyboard.press("Escape");
      await page.getByText(/former@example.test/).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SHOTS)
        await page.screenshot({
          fullPage: true,
          path: path.join(process.env.SHOTS, `hold-${lang}-${width}.png`),
        });
      const n = commands.length;
      const withdraw = button(en ? "Withdraw reservation" : "Отказаться от брони");
      await withdraw.click();
      await dialog
        .getByRole("button", { name: en ? "Keep reservation" : "Оставить бронь", exact: true })
        .click();
      assert.equal(commands.length, n);
      await withdraw.click();
      withdrawal = 401;
      await dialog
        .getByRole("button", {
          name: en ? "Confirm cancellation" : "Подтвердить отмену",
          exact: true,
        })
        .click();
      await page.waitForURL((u) => u.pathname === "/login");
      const back = new URL(page.url()).searchParams.get("returnTo");
      assert.equal(back, `/me/events/print-studio?lang=${lang}#withdraw=${id}`);
      await page.goto(web + back);
      await dialog.waitFor();
      assert.equal(commands.length, n + 1);
      withdrawal = 409;
      await dialog
        .getByRole("button", {
          name: en ? "Confirm cancellation" : "Подтвердить отмену",
          exact: true,
        })
        .click();
      await dialog.getByText(en ? /without a refund/ : /без возврата денег/).waitFor();
      assert.equal(commands.length, n + 2);
      assert.equal(commands.at(-1), null);
      withdrawal = 202;
      status = "checking";
      allowed = false;
      await dialog
        .getByRole("button", {
          name: en ? "Accept this outcome" : "Подтвердить это последствие",
          exact: true,
        })
        .click();
      await page
        .getByRole("heading", { name: en ? "Payment is being checked" : "Проверяем оплату" })
        .waitFor();
      assert.equal(await pay.count(), 0);
      status = "expired";
      await page.reload();
      await page
        .getByRole("heading", { name: en ? "Reservation expired" : "Срок брони истёк" })
        .waitFor();
      assert.equal(await withdraw.count(), 0);
      assert.equal(await pay.count(), 0);
      assert.equal(commands.length, n + 3);
      assert.equal(commands.at(-1), "cancel_no_refund");
    }
    console.log(
      "RU/EN: подтверждение и восстановление, собственное место, бронь, история, повторный вход, проверка и истечение.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
