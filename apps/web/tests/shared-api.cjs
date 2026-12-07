const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

const web = "https://web.eventhub.test",
  api = "https://api.eventhub.test/api/v1";
const query = "?lang=en&from=2000-01-01&sort=start";
async function direct(path, init) {
  return fetch(api + path, { ...init, redirect: "error", signal: AbortSignal.timeout(10000) });
}
async function mailLink(email, path) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const inbox = await (
      await fetch("http://mailpit:8025/api/v1/search?query=" + encodeURIComponent("to:" + email))
    ).json();
    for (const { ID } of inbox.messages) {
      const letter = await (await fetch("http://mailpit:8025/api/v1/message/" + ID)).json();
      const link = letter.Text.trim().split("\n").at(-1);
      if (link.startsWith(web + path + "?")) return new URL(link);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw Error("Нет ожидаемого письма " + path);
}
async function main() {
  const accounts = JSON.parse(readFileSync(0, "utf8"));
  const guest = await direct("/me/events");
  assert.equal(guest.status, 401);
  assert.deepEqual(await guest.json(), { error: "authentication_required" });
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const publicPage = await browser.newPage({ ignoreHTTPSErrors: true });
    await publicPage.goto(web + "/" + query);
    const ids = await publicPage
      .locator('main h4 a[href^="/events/"]')
      .evaluateAll((links) => links.map((a) => new URL(a.href).pathname.split("/").pop()));
    assert.ok(accounts.every((a) => ids.includes(a.event)));
    const catalog = await direct("/events" + query);
    assert.equal(catalog.status, 200);
    assert.deepEqual(
      ids,
      (await catalog.json()).map((e) => e.id),
    );
    console.log("Подборка:", ids.join(", "));
    await publicPage.close();
    for (const [
      i,
      { email, password, event, registration, organizer, hold },
    ] of accounts.entries()) {
      const peer = accounts[1 - i];
      const token = await direct("/sessions/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      assert.equal(token.status, 200);
      const headers = { Authorization: `Bearer ${(await token.json()).access_token}` };
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const en = i === 1,
        suffix = en ? "?lang=en" : "";
      await page.goto(web + "/login?returnTo=/me/events" + (en ? "&lang=en" : ""));
      await page.getByLabel("Email").fill(email);
      await page.getByLabel(en ? "Password" : "Пароль", { exact: true }).fill(password);
      await page.getByRole("button", { name: en ? "Sign in" : "Войти", exact: true }).click();
      const compare = async (path, status) => {
        const fromSite = await page.evaluate(async (url) => {
          const response = await fetch(url, { credentials: "include", cache: "no-store" });
          return { status: response.status, data: await response.json() };
        }, api + path);
        const fromApi = await direct(path, { headers });
        assert.equal(fromSite.status, status);
        assert.equal(fromApi.status, status);
        const data = await fromApi.json();
        assert.deepEqual(fromSite.data, data);
        return data;
      };
      const link = page.locator(`main h2 a[href="/me/events/${event}${suffix}"]`);
      await link.waitFor();
      const data = await compare("/me/events", 200);
      assert.deepEqual(
        data.events.map((e) => e.id),
        [event],
      );
      assert.equal(data.events[0].isBooker, true);
      assert.equal(data.events[0].invitationSource, en ? undefined : "inviter@example.invalid");
      assert.equal(data.events[0].freeParticipation, en ? undefined : true);
      if (!en)
        await page.getByText("Запись оформил: inviter@example.invalid", { exact: true }).waitFor();
      assert.equal(
        await page
          .locator("main li")
          .filter({ hasText: en ? " · Free" : " · Бесплатно" })
          .count(),
        en ? 0 : 1,
      );
      assert.equal(await page.locator("main li h2 a").count(), 1);
      assert.deepEqual((await compare("/me/navigation", 200)).identity, { email });
      const path = `/me/events/${event}`;
      await link.click();
      await page.getByRole("listitem").filter({ hasText: email }).waitFor();
      const detail = await compare(path, 200);
      assert.deepEqual(
        detail.registrations.find((r) => r.email === email),
        { id: registration, email, canCancel: !!data.events[0].cancellableOwnSeatId },
      );
      assert.equal(detail.isParticipant, true);
      assert.equal(await page.getByText(peer.email, { exact: false }).count(), 0);
      assert.equal(detail.registrations[0].canCancel, true);
      await page
        .getByRole("listitem")
        .filter({ hasText: email })
        .getByRole("button", { name: en ? "Cancel registration" : "Отменить запись", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: en ? "Confirm cancellation" : "Подтвердить отмену" })
        .click();
      await page.getByRole("heading", { name: en ? "History" : "История", exact: true }).waitFor();
      await page.reload();
      await page.getByRole("heading", { name: en ? "History" : "История", exact: true }).waitFor();
      assert.deepEqual((await compare(path, 200)).history, [
        { id: registration, email, status: "canceled" },
      ]);
      const other = `/me/events/${peer.event}`;
      await page.goto(web + other);
      await page.getByText("Мероприятие недоступно.", { exact: true }).waitFor();
      assert.deepEqual(await compare(other, 404), { error: "not_found" });
      if (organizer) {
        await page.goto(web + "/organizer/events" + suffix);
        const search = page.getByRole("searchbox");
        await search.fill("@roster.invalid");
        await page.getByLabel(en ? "Include canceled" : "Включить отменённые").check();
        await page
          .getByText(
            en
              ? "Showing 100 of 137, including canceled: 1"
              : "Показано 100 из 137, из них отменённых: 1",
          )
          .waitFor();
        await search.fill("137@roster.invalid");
        await page.getByText("137@roster.invalid", { exact: true }).waitFor();
        await page.getByRole("button", { name: en ? "Prepare CSV" : "Подготовить CSV" }).click();
        const download = page.waitForEvent("download");
        await page.getByRole("button", { name: en ? "Download CSV" : "Скачать CSV" }).click();
        const csv = readFileSync(await (await download).path(), "utf8");
        assert.ok(csv.includes("137@roster.invalid") && !csv.includes("136@roster.invalid"));
        console.log("Служебный поиск, оба счётчика и CSV проверены в браузере.");
      }
      assert.ok(process.env.DEV_FREE_ID, "Не передан ID бесплатной демовстречи");
      const free = `/events/${process.env.DEV_FREE_ID}`;
      const submit = page.getByRole("button", {
        name: en ? "Confirm registration" : "Подтвердить запись",
        exact: true,
      });
      const openGroup = async () => {
        await page.goto(web + free + suffix);
        await page
          .getByRole("button", { name: en ? "Register" : "Записаться", exact: true })
          .click();
      };
      await openGroup();
      const form = page.getByRole("dialog");
      const self = form.getByRole("checkbox");
      assert.equal(await form.getByLabel("Email", { exact: true }).inputValue(), email);
      if (en) await self.uncheck();
      const add = form.getByRole("button", { name: en ? "Add participant" : "Добавить участника" });
      const names = form.getByLabel(en ? "Name" : "Имя", { exact: true }),
        emails = form.getByLabel("Email", { exact: true });
      await names.first().fill("Первый");
      if (en) await emails.first().fill("group-a@example.invalid");
      await add.click();
      await names.nth(1).fill("Второй");
      await emails.nth(1).fill(await emails.first().inputValue());
      await submit.click();
      await form.getByRole("alert").waitFor();
      assert.equal(await names.first().inputValue(), "Первый");
      await emails.nth(1).fill(en ? "group-b@example.invalid" : "group-c@example.invalid");
      for (let n = 2; n < 10; n++) await add.click();
      assert.equal(await add.isDisabled(), true);
      for (let n = 10; n > 2; n--)
        await form
          .getByRole("button", {
            name: `${en ? "Remove participant" : "Удалить участника"} ${n}`,
            exact: true,
          })
          .click();
      await submit.click();
      await page
        .getByText(
          en ? "Registration confirmed. Participants: 2." : "Запись подтверждена. Участников: 2.",
          { exact: true },
        )
        .waitFor();
      const group = await compare("/me" + free, 200);
      assert.deepEqual(
        group.registrations.map((r) => r.email).sort((a, b) => a.localeCompare(b)),
        (en
          ? ["group-a@example.invalid", "group-b@example.invalid"]
          : [email, "group-c@example.invalid"]
        ).sort((a, b) => a.localeCompare(b)),
      );
      if (en) {
        await openGroup();
        await names.first().fill("Заказчик");
        await submit.click();
        await page.getByText("Registration confirmed. Participants: 1.", { exact: true }).waitFor();
        assert.equal((await compare("/me" + free, 200)).registrations.length, 3);
      }
      await page.goto(web + "/me/events" + suffix);
      const freeCard = page
        .locator("main li")
        .filter({ has: page.locator(`a[href="/me${free}${suffix}"]`) });
      await freeCard.getByText(en ? / · Free$/ : / · Бесплатно$/).waitFor();
      const lang = en ? "en" : "ru";
      const target = en
        ? `${path}?lang=en&from=mail#withdraw=${hold}`
        : `/me${free}?lang=ru&from=mail#cancel=${group.registrations.find((r) => r.email === email).id}`;
      await page.goto(web + "/recover?" + new URLSearchParams({ lang, returnTo: target }));
      await page.getByLabel("Email", { exact: true }).fill(email);
      const accepted = page.waitForResponse(
        (r) => r.url() === api + "/accounts/recovery/request" && r.request().method() === "POST",
      );
      await page.getByRole("button", { name: en ? "Send link" : "Отправить ссылку" }).click();
      assert.equal((await accepted).status(), 202);
      await page
        .getByText(
          en
            ? "If the account exists, check your email for a recovery link."
            : "Если аккаунт существует, ссылка для восстановления придёт на почту.",
        )
        .waitFor();
      const reset = await mailLink(email, "/recover");
      assert.equal(reset?.origin, web);
      assert.equal(reset.pathname, "/recover");
      assert.equal(reset.searchParams.get("returnTo"), target);
      assert.equal(reset.searchParams.get("lang"), en ? "en" : "ru");
      await page.goto(reset.href);
      await page
        .getByLabel(en ? "New password" : "Новый пароль", { exact: true })
        .fill(password + "2");
      await page.getByRole("button", { name: en ? "Change password" : "Изменить пароль" }).click();
      await page
        .getByText(en ? "Your password has been changed." : "Пароль изменён.", { exact: true })
        .waitFor();
      let deletes = 0;
      page.on("request", (r) => {
        if (r.method() === "DELETE") deletes++;
      });
      await page
        .getByRole("link", { name: en ? "Return to sign in" : "Вернуться ко входу" })
        .click();
      await page.getByLabel("Email").fill(email);
      await page.getByLabel(en ? "Password" : "Пароль", { exact: true }).fill(password + "2");
      await page.getByRole("button", { name: en ? "Sign in" : "Войти", exact: true }).click();
      await page.waitForURL(web + target);
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.goto(web + path + `?lang=${lang}#cancel=${registration}`);
      await page.getByRole("heading", { name: en ? "History" : "История", exact: true }).waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(deletes, 0);
      await context.close();
      const guest = accounts[i].guest;
      const invite = await browser.newPage({ ignoreHTTPSErrors: true });
      const returnTo = `/me/events/print-studio?lang=${lang}&from=invite#cancel=${guest.seat}`;
      let guestDeletes = 0;
      invite.on("request", (r) => {
        if (r.method() === "DELETE") guestDeletes++;
      });
      await invite.goto(web + "/register?" + new URLSearchParams({ lang, returnTo }));
      const fill = async () => {
        await invite.getByLabel("Email", { exact: true }).fill(guest.email);
        await invite.locator("main input[type=password]").fill(password);
      };
      await fill();
      await invite.locator("main button[type=submit]").click();
      const verification = await mailLink(guest.email, "/confirm-email");
      assert.equal(verification.searchParams.get("returnTo"), returnTo);
      await invite.goto(verification.href);
      await invite.getByRole("button", { name: en ? "Verify email" : "Подтвердить email" }).click();
      await invite
        .getByText(en ? "Email verified." : "Email подтверждён.", { exact: true })
        .waitFor();
      await invite.locator('main a[href^="/login?"]').click();
      await fill();
      await invite.locator("main button[type=submit]").click();
      await invite.waitForURL(web + returnTo);
      await invite.getByRole("dialog").getByText(guest.email, { exact: true }).waitFor();
      assert.equal(guestDeletes, 0);
      await invite.goto(web + "/me/events?lang=" + lang);
      await invite
        .getByText((en ? "Registered by" : "Запись оформил") + ": inviter@example.invalid", {
          exact: true,
        })
        .waitFor();
      assert.equal(
        await invite
          .locator("main li")
          .filter({ hasText: en ? " · Free" : " · Бесплатно" })
          .count(),
        0,
      );
      await invite.close();
      console.log(
        `${en ? "EN" : "RU"}: ${event}, вход, отмена, история после обновления; чужая карточка: 404.`,
      );
    }
    console.log("Гость: 401 без данных участника.");
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
