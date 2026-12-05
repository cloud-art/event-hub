const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require("/opt/node_modules/playwright-core");

const web = "https://web.eventhub.test", api = "https://api.eventhub.test/api/v1";
const query = "?lang=en&from=2000-01-01&sort=start";
async function direct(path, init) {
  return fetch(api + path, { ...init, redirect: "error", signal: AbortSignal.timeout(10000) });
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
    const ids = await publicPage.locator('main h4 a[href^="/events/"]').evaluateAll(links =>
      links.map(a => new URL(a.href).pathname.split("/").pop()));
    assert.ok(accounts.every(a => ids.includes(a.event)));
    const catalog = await direct("/events" + query);
    assert.equal(catalog.status, 200);
    assert.deepEqual(ids, (await catalog.json()).map(e => e.id));
    console.log("Подборка:", ids.join(", "));
    await publicPage.close();
    for (const [i, { email, password, event, registration, organizer }] of accounts.entries()) {
      const peer = accounts[1 - i];
      const token = await direct("/sessions/token", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }) });
      assert.equal(token.status, 200);
      const headers = { Authorization: `Bearer ${(await token.json()).access_token}` };
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const en=i===1, suffix=en?"?lang=en":"";
      await page.goto(web + "/login?returnTo=/me/events"+(en?"&lang=en":""));
      await page.getByLabel("Email").fill(email);
      await page.getByLabel(en?"Password":"Пароль",{exact:true}).fill(password);
      await page.getByRole("button", { name: en?"Sign in":"Войти", exact: true }).click();
      const compare = async (path, status) => {
        const fromSite = await page.evaluate(async url => {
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
      assert.deepEqual(data.events.map(e => e.id), [event]);
      assert.equal(await page.locator('main li h2 a').count(), 1);
      assert.deepEqual((await compare("/me/navigation",200)).identity,{email});
      const path = `/me/events/${event}`;
      await link.click();
      await page.getByRole("listitem").filter({ hasText: email }).waitFor();
      const detail = await compare(path, 200);
      assert.deepEqual(detail.registrations, [{ id: registration, email,canCancel:!!data.events[0].cancellableOwnSeatId }]);
      assert.equal(detail.isParticipant, true);
      assert.equal(await page.getByText(peer.email, { exact: false }).count(), 0);
      assert.equal(detail.registrations[0].canCancel,true);
      await page.getByRole("button",{name:en?"Cancel registration":"Отменить запись",exact:true}).click();
      await page.getByRole("dialog").getByRole("button",{name:en?"Confirm cancellation":"Подтвердить отмену"}).click();
      await page.getByRole("heading",{name:en?"History":"История",exact:true}).waitFor();
      await page.reload();
      await page.getByRole("heading",{name:en?"History":"История",exact:true}).waitFor();
      assert.deepEqual((await compare(path,200)).history,[{id:registration,email,status:"canceled"}]);
      const other = `/me/events/${peer.event}`;
      await page.goto(web + other);
      await page.getByText("Мероприятие недоступно.", { exact: true }).waitFor();
      assert.deepEqual(await compare(other, 404), { error: "not_found" });
      if (organizer) {
        await page.goto(web+"/organizer/events"+suffix);
        const search=page.getByRole("searchbox");
        await search.fill("@roster.invalid");
        await page.getByLabel(en?"Include canceled":"Включить отменённые").check();
        await page.getByText(en?"Showing 100 of 137, including canceled: 1":"Показано 100 из 137, из них отменённых: 1").waitFor();
        await search.fill("137@roster.invalid");
        await page.getByText("137@roster.invalid",{exact:true}).waitFor();
        await page.getByRole("button",{name:en?"Prepare CSV":"Подготовить CSV"}).click();
        const download=page.waitForEvent("download");
        await page.getByRole("button",{name:en?"Download CSV":"Скачать CSV"}).click();
        const csv=readFileSync(await (await download).path(),"utf8");
        assert.ok(csv.includes("137@roster.invalid") && !csv.includes("136@roster.invalid"));
        console.log("Служебный поиск, оба счётчика и CSV проверены в браузере.");
      }
      const free="/events/dev-open-meeting";
      const submit=page.getByRole("button",{name:en?"Confirm registration":"Подтвердить запись",exact:true});
      const openGroup=async()=>{
        await page.goto(web+free+suffix);
        await page.getByRole("button",{name:en?"Register":"Записаться",exact:true}).click();
      };
      await openGroup();
      const form=page.getByRole("dialog");
      const self=form.getByRole("checkbox");
      assert.equal(await form.getByLabel("Email",{exact:true}).inputValue(),email);
      if (en) await self.uncheck();
      const add=form.getByRole("button",{name:en?"Add participant":"Добавить участника"});
      const names=form.getByLabel(en?"Name":"Имя",{exact:true}), emails=form.getByLabel("Email",{exact:true});
      await names.first().fill("Первый");
      if (en) await emails.first().fill("group-a@example.invalid");
      await add.click();
      await names.nth(1).fill("Второй");
      await emails.nth(1).fill(await emails.first().inputValue());
      await submit.click();
      await form.getByRole("alert").waitFor();
      assert.equal(await names.first().inputValue(),"Первый");
      await emails.nth(1).fill(en?"group-b@example.invalid":"group-c@example.invalid");
      for (let n=2;n<10;n++) await add.click();
      assert.equal(await add.isDisabled(),true);
      for (let n=10;n>2;n--) await form.getByRole("button",{name:`${en?"Remove participant":"Удалить участника"} ${n}`,exact:true}).click();
      await submit.click();
      await page.getByText(en?"Registration confirmed. Participants: 2.":"Запись подтверждена. Участников: 2.",{exact:true}).waitFor();
      const group=await compare("/me"+free,200);
      assert.deepEqual(group.registrations.map(r=>r.email).sort(),(en?["group-a@example.invalid","group-b@example.invalid"]:[email,"group-c@example.invalid"]).sort());
      if (en) {
        await openGroup();
        await names.first().fill("Заказчик");
        await submit.click();
        await page.getByText("Registration confirmed. Participants: 1.",{exact:true}).waitFor();
        assert.equal((await compare("/me"+free,200)).registrations.length,3);
      }
      await page.goto(web+"/recover?lang="+(en?"en":"ru")+"&returnTo=/me/events");
      await page.getByLabel("Email",{exact:true}).fill(email);
      await page.getByRole("button",{name:en?"Send link":"Отправить ссылку"}).click();
      await page.getByText(en?"If the account exists, check your email for a recovery link.":"Если аккаунт существует, ссылка для восстановления придёт на почту.").waitFor();
      let reset;
      for (let attempt=0;attempt<30 && !reset;attempt++) {
        const inbox=await (await fetch("http://mailpit:8025/api/v1/search?query="+encodeURIComponent("to:"+email))).json();
        if (inbox.messages.length) {
          const letter=await (await fetch("http://mailpit:8025/api/v1/message/"+inbox.messages[0].ID)).json();
          reset=new URL(letter.Text.trim().split("\n").at(-1));
        } else await new Promise(resolve=>setTimeout(resolve,500));
      }
      assert.equal(reset?.origin,web);
      assert.equal(reset.pathname,"/recover");
      assert.equal(reset.searchParams.get("lang"),en?"en":"ru");
      await page.goto(reset.href);
      await page.getByLabel(en?"New password":"Новый пароль",{exact:true}).fill(password+"2");
      await page.getByRole("button",{name:en?"Change password":"Изменить пароль"}).click();
      await page.getByText(en?"Your password has been changed.":"Пароль изменён.",{exact:true}).waitFor();
      await context.close();
      console.log(`${en?"EN":"RU"}: ${event}, вход, отмена, история после обновления; чужая карточка: 404.`);
    }
    console.log("Гость: 401 без данных участника.");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
