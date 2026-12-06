const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = process.env.WEB_URL;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: process.env.WEB_HOST_RULE ? [`--host-resolver-rules=${process.env.WEB_HOST_RULE}`] : [],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const main = page.getByRole("main").last();
    const email = `${randomUUID()}@example.invalid`,
      password = randomUUID();
    const fill = async () => {
      await main.getByLabel("Email").fill(email);
      await main.locator('input[type="password"]').fill(password);
    };
    await page.goto(`${web}/register?lang=en&returnTo=https://example.invalid/`);
    const login = main.getByRole("link", { name: "Sign in" });
    assert.equal(
      new URL(await login.getAttribute("href"), web).searchParams.get("returnTo"),
      "/?lang=en",
    );
    await fill();
    let attempts = 0;
    await page.route("**/api/accounts", async (route) => {
      attempts++;
      assert.deepEqual(route.request().postDataJSON(), {
        email,
        password,
        lang: "en",
        returnTo: "/?lang=en",
      });
      assert.ok(await main.getByRole("button").isDisabled());
      if (attempts === 1) await route.abort();
      else await route.fulfill({ status: 202, body: "" });
    });
    await main.getByRole("button", { name: "Create an account" }).click();
    await main.getByRole("alert").waitFor();
    assert.equal(attempts, 1);
    await main.getByRole("button", { name: "Create an account" }).click();
    await main.getByRole("status").filter({ hasText: "Check your email" }).waitFor();
    assert.equal(attempts, 2);
    await page.unroute("**/api/accounts");
    await login.click();
    await main.getByRole("link", { name: "Create an account" }).waitFor();
    const card = `${web}/events/print-studio?lang=ru&from=catalog#program`;
    await page.goto(card);
    const toLogin = page.locator('a[href^="/login"]').filter({ hasText: "Войти" }).first();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('a[href^="/login"]')).some((a) =>
        a.href.includes("%23program"),
      ),
    );
    await toLogin.click();
    const toRegister = main.getByRole("link", { name: "Создать аккаунт" });
    await toRegister.click();
    await fill();
    const registerUrl = page.url();
    await main.getByRole("button", { name: "Создать аккаунт" }).click();
    const accepted = await main.getByRole("status").innerText();
    await main.getByRole("link", { name: "Войти" }).click();
    await fill();
    await main.getByRole("button", { name: "Войти" }).click();
    await main.getByRole("alert").filter({ hasText: "подтверждение" }).waitFor();
    const mail = process.env.MAILPIT_URL;
    let message;
    for (let i = 0; i < 30 && !message; i++) {
      const inbox = await fetch(
        `${mail}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
      ).then((r) => r.json());
      message = inbox.messages[0];
      if (!message) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(message, "Не получено письмо подтверждения");
    const { Text } = await fetch(`${mail}/api/v1/message/${message.ID}`).then((r) => r.json());
    const verify = await page.context().newPage();
    const link = Text.match(/https?:\/\/\S+\/confirm-email\?\S+#[a-f0-9]{64}/)[0];
    assert.equal(new URL(link).origin, new URL(web).origin);
    assert.equal(new URL(link).searchParams.get("returnTo"), card.slice(web.length));
    await verify.goto(link);
    await verify.getByRole("button", { name: "Подтвердить email" }).click();
    await verify.getByText("Email подтверждён.", { exact: true }).waitFor();
    assert.equal(new URL(verify.url()).hash, "");
    await verify.route("**/api/accounts/confirm-email", (route) => route.abort(), { times: 1 });
    await verify.goto("about:blank");
    await verify.goto(link);
    await verify.getByRole("button", { name: "Подтвердить email" }).click();
    await verify.getByText("Не удалось подтвердить email. Попробуйте ещё раз.").waitFor();
    await verify.getByRole("button", { name: "Подтвердить email" }).click();
    await verify.getByText("Ссылка недействительна или устарела.", { exact: true }).waitFor();
    await verify.close();
    await page.goto(registerUrl);
    await fill();
    await main.getByRole("button", { name: "Создать аккаунт" }).click();
    assert.equal(await main.getByRole("status").innerText(), accepted);
    await main.getByRole("link", { name: "Войти" }).click();
    await fill();
    await main.getByRole("button", { name: "Войти" }).click();
    await page.waitForURL(card);
    console.log(
      "Проверены обе локали, ошибка и повтор, подтверждение email и возврат на исходную карточку.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
