const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = process.env.WEB_URL,
    api = process.env.ACCOUNT_API_ORIGIN;
  const event = process.env.ACCOUNT_EVENT_ID,
    db = process.env.TEST_DB_CONTAINER;
  const mailpit = process.env.MAILPIT_URL;
  assert(
    web && api && event && (mailpit || db),
    "Нужны изолированный стенд, мероприятие и Mailpit или тестовая БД",
  );
  const args = ["--no-proxy-server"];
  if (!mailpit)
    args.unshift(
      `--host-resolver-rules=MAP ${new URL(web).hostname} 127.0.0.1, MAP ${new URL(api).hostname} 127.0.0.1`,
    );
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args,
  });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      timezoneId: "Asia/Novosibirsk",
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    const password = randomUUID();
    const email = () => `${randomUUID()}@example.invalid`;
    const owner = email(),
      colleague = email(),
      other = email();
    const tokenFromMail = async (address) => {
      const search = new URL("/api/v1/search", mailpit);
      search.searchParams.set("query", `to:${address}`);
      const deadline = AbortSignal.timeout(120000);
      const read = async (url) => {
        const response = await fetch(url, { signal: deadline });
        assert.equal(response.status, 200, "Не удалось прочитать почту в Mailpit");
        return response.json();
      };
      const prefix = new URL("/confirm-email", web).href + "#";
      while (!deadline.aborted) {
        const { messages } = await read(search);
        for (const message of messages) {
          if (!message.To.some((to) => to.Address === address)) continue;
          const { Text } = await read(
            new URL(`/api/v1/message/${encodeURIComponent(message.ID)}`, mailpit),
          );
          const token = Text.split(prefix)[1]?.match(/^([0-9a-f]{64})\b/)?.[1];
          if (token) return token;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error(`Mailpit: не получено письмо подтверждения для ${address}`);
    };
    const confirmAccount = async (address) => {
      const setup = await context.newPage();
      try {
        await setup.goto(`${api}/api/v1/events`);
        const post = (path, body) =>
          setup.evaluate(
            async ([path, body]) =>
              (
                await fetch(`/api/v1/${path}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                })
              ).status,
            [path, body],
          );
        assert.equal(await post("accounts", { email: address, password }), 202);
        const token = mailpit
          ? await tokenFromMail(address)
          : execFileSync(
              "docker",
              [
                "exec",
                db,
                "psql",
                "-U",
                "postgres",
                "-Atc",
                `SELECT pending_token FROM accounts WHERE email='${address}'`,
              ],
              { encoding: "utf8", timeout: 5000 },
            ).trim();
        assert.equal(await post("accounts/confirm-email", { token }), 204);
      } finally {
        await setup.close();
      }
      await page.bringToFront();
    };
    const login = async (address, returnUrl) => {
      if (returnUrl === card)
        await page.locator("main").getByRole("link", { name: "Войти", exact: true }).click();
      await page.getByLabel("Email").fill(address);
      await page.getByLabel("Пароль").fill(password);
      await page.getByRole("button", { name: "Войти" }).click();
      await page.waitForURL(returnUrl);
    };
    // Выход — из меню профиля в шапке; сайт возвращает на главную.
    const logout = async () => {
      await page.locator("button.site-profile-trigger").click();
      await page.getByRole("button", { name: "Выйти", exact: true }).click();
      await page.waitForURL((u) => u.pathname === "/");
    };
    const list = `${web}/me/events`,
      detail = `${list}/${event}`,
      card = `${web}/events/${event}`;
    await confirmAccount(owner);
    await page.goto(card);
    await login(owner, card);
    await page.getByRole("button", { name: "Записаться" }).click();
    // Форма группы предлагает и место заказчика; здесь записывается только коллега.
    const form = page.getByRole("dialog");
    await form.getByRole("checkbox").uncheck();
    await form.getByLabel("Имя", { exact: true }).fill("Коллега");
    await form.getByLabel("Email", { exact: true }).fill(colleague);
    await form.getByRole("button", { name: "Подтвердить запись" }).click();
    await page.getByText("Запись подтверждена.", { exact: false }).waitFor();
    await page.getByRole("navigation").getByRole("link", { name: "Мои мероприятия" }).click();
    await page.locator(`main a[href="/me/events/${event}"]`).click();
    await page.getByRole("main").getByText(colleague).waitFor();
    assert.equal(await page.getByRole("link", { name: "Перейти к трансляции" }).count(), 0);
    await logout();
    await confirmAccount(colleague);
    await page.goto(detail);
    await login(colleague, detail);
    await page.getByRole("link", { name: "Перейти к трансляции" }).waitFor();
    await page.getByText(/Ваше время:.*16:00/).waitFor();
    await page.getByText(/12:00 \(Москва\)/).waitFor();
    await logout();
    await confirmAccount(other);
    await page.goto(list);
    await page.waitForURL((u) => u.pathname === "/login");
    await login(other, list);
    await page.getByText("У вас пока нет мероприятий.").waitFor();
    await page.goto(detail);
    await page.getByText("Мероприятие недоступно.").waitFor();
    assert.equal(await page.getByRole("link", { name: "Перейти к трансляции" }).count(), 0);
    await page.route(`${api}/api/v1/me/events`, (route) => route.abort());
    await page.goto(list);
    await page
      .getByRole("main")
      .getByRole("alert")
      .filter({ hasText: "Не удалось загрузить данные." })
      .waitFor();
    await page.unroute(`${api}/api/v1/me/events`);
    await page.getByRole("button", { name: "Повторить" }).click();
    await page.getByText("У вас пока нет мероприятий.").waitFor();
    console.log(
      "Кабинет: оформление, возврат, доступ, часовые пояса, смена аккаунтов и повтор после ошибки проверены.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
