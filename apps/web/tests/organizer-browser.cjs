const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

const web = process.env.WEB_URL;
const api = `${process.env.ACCOUNT_API_ORIGIN || "https://organizer.invalid"}/api/v1/organizer/events`;
const events = [{ id: "studio", title: "Мастерская " + "печатной графики ".repeat(10).trim() },
  { id: "hall", title: "Выставка" }];
const row = { name: "Анна", email: "studio@example.invalid", status: "Подтверждена", date: "02.12" };
const longEmail = `${"participant".repeat(6)}@example.invalid`;
const headers = { "access-control-allow-origin": web, "access-control-allow-credentials": "true" };
const list = (participants, hasMore = false) => ({ json: { participants, hasMore } });
const job = state => ({ json: { id: "test-job", state } });

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

async function tabTo(page, control) {
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    if (await control.evaluate(el => el === document.activeElement)) {
      assert.ok(await control.evaluate(el => {
        const style = getComputedStyle(el);
        return el.matches(":focus-visible") && (style.outlineStyle !== "none" || style.boxShadow !== "none");
      }), "У элемента должен быть видимый клавиатурный фокус");
      return;
    }
    if (await page.evaluate(() => document.activeElement === document.body)) break;
  }
  assert.fail(`Не удалось перейти клавишей Tab к ${control}`);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    if (process.env.SHOTS) await fs.mkdir(process.env.SHOTS, { recursive: true });
    const main = page.getByRole("main");
    const text = value => main.getByText(value, { exact: true });
    const button = name => main.getByRole("button", { name, exact: true });
    const select = main.getByRole("combobox", { name: "Мероприятие" });
    const filter = main.getByRole("checkbox", { name: "Включить отменённые записи" });
    const more = button("Показать ещё"), prepare = button("Подготовить CSV"), download = button("Скачать CSV");
    const table = main.getByRole("table");
    const open = () => page.goto(`${web}/organizer/events`, { waitUntil: "domcontentloaded" });
    const clean = async () => {
      for (const locator of [table, more, prepare, download, text(row.email)]) assert.equal(await locator.count(), 0);
    };
    let respond;
    const unexpected = [];
    await page.route(url => url.origin === new URL(api).origin && url.pathname.startsWith("/api/"), async route => {
      const request = route.request();
      const key = `${request.method()} ${request.url().slice(api.length)}`;
      const response = await respond(key);
      if (!response) unexpected.push(key);
      await route.fulfill({ headers, ...(response || { status: 501 }) });
    });
    const success = key => ({
      "GET ": { json: { events } },
      "GET /studio/participants?offset=0": list([row]),
      "POST /studio/exports": job("queued"),
      "GET /studio/exports/test-job": job("ready"),
      "GET /studio/exports/test-job/file": { status: 403 },
    })[key];

    // Исходный сценарий: отзыв права после подготовки файла скрывает прежние данные.
    respond = success;
    await open();
    await text(row.email).waitFor();
    await prepare.click();
    await text("Готовим файл…").waitFor();
    assert.ok(await prepare.isDisabled());
    await text("Файл готов.").waitFor();
    await download.click();
    await text("Доступ закрыт.").waitFor();
    await clean();

    const loading = gate();
    respond = async key => {
      if (key === "GET ") { await loading.wait; return { json: { events: [] } }; }
    };
    await open();
    await text("Загружаем мероприятия…").waitFor();
    await clean();
    loading.release();
    await text("Нет доступных мероприятий.").waitFor();
    await clean();

    for (const status of [401, 403, 404, 500]) {
      respond = key => key === "GET /studio/participants?offset=100" ? { status } :
        key === "GET /studio/participants?offset=0" ? list([row], true) : success(key);
      await open();
      await text(row.email).waitFor();
      await more.click();
      if (status === 401) {
        const login = main.getByRole("link", { name: "Войти", exact: true });
        await login.waitFor();
        const url = new URL(await login.getAttribute("href"), web);
        assert.equal(url.pathname, "/login");
        assert.equal(url.searchParams.get("returnTo"), "/organizer/events");
      } else {
        await text(status === 500 ? "Не удалось получить данные." : "Доступ закрыт.").waitFor();
        await button("Повторить").waitFor();
      }
      await clean();
      if (status === 500) {
        respond = success;
        await button("Повторить").click();
        await text(row.email).waitFor();
      }
    }

    // Для обоих переключений исходное состояние содержит вторую страницу и готовое задание.
    for (const change of ["мероприятие", "флажок"]) {
      const second = gate();
      const newQuery = change === "мероприятие" ? "/hall/participants?offset=0" :
        "/studio/participants?offset=0&includeCancelled=1";
      respond = async key => {
        if (key === "GET /studio/participants?offset=0") return list([row], true);
        if (key === "GET /studio/participants?offset=100") {
          await second.wait;
          return list([{ ...row, name: "Иван" }]);
        }
        if (key === `GET ${newQuery}`) return list([]);
        if (key === "POST /studio/exports") return job("ready");
        return success(key);
      };
      await open();
      await text(row.email).waitFor();
      assert.equal(await select.inputValue(), "studio");
      assert.equal(await filter.isChecked(), false);
      await more.click();
      await text("Загружаем участников…").waitFor();
      assert.ok(await more.isDisabled());
      assert.ok(await prepare.isDisabled());
      assert.ok(await text(row.email).isVisible());
      second.release();
      await text("Иван").waitFor();
      assert.deepEqual(await table.locator("tbody tr td:first-child").allTextContents(), ["Анна", "Иван"]);
      assert.equal(await more.count(), 0);
      await prepare.click();
      await text("Файл готов.").waitFor();
      if (change === "мероприятие") await select.press("ArrowDown");
      else await filter.press("Space");
      await text("Участников нет.").waitFor();
      for (const old of [table, more, download, text("Файл готов.")]) assert.equal(await old.count(), 0);
      assert.ok(await prepare.isEnabled());
    }

    const start = gate();
    const csv = "name,email\nАнна,studio@example.invalid\n";
    let attempts = 0;
    respond = async key => {
      if (key === "POST /studio/exports") { attempts++; await start.wait; return job("queued"); }
      if (key === "GET /studio/exports/test-job") return job(attempts === 1 ? "failed" : "ready");
      if (key === "GET /studio/exports/test-job/file") return { contentType: "text/csv", body: csv };
      return success(key);
    };
    await open();
    await text(row.email).waitFor();
    await prepare.click();
    assert.ok(await prepare.isDisabled());
    start.release();
    await text("Не удалось подготовить файл.").waitFor();
    await prepare.click();
    await text("Файл готов.").waitFor();
    const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
    assert.equal(file.suggestedFilename(), "participants.csv");
    assert.equal(await fs.readFile(await file.path(), "utf8"), csv);
    assert.equal(attempts, 2);

    respond = key => key === "GET /studio/participants?offset=0" ? list([{ ...row, email: longEmail }]) :
      key === "POST /studio/exports" ? job("ready") : success(key);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await open();
      await text(longEmail).waitFor();
      assert.equal(await select.locator("option:checked").textContent(), events[0].title);
      assert.deepEqual(await table.getByRole("columnheader").allTextContents(), ["Имя", "Электронная почта", "Статус", "Дата записи"]);
      for (const field of [select, filter, prepare]) await tabTo(page, field);
      await page.keyboard.press("Enter");
      const ready = text("Файл готов.");
      await ready.waitFor();
      const message = await ready.boundingBox(), action = await download.boundingBox();
      assert.ok(message && action && (message.y + message.height <= action.y || action.y + action.height <= message.y ||
        message.x + message.width <= action.x || action.x + action.width <= message.x), `Сообщение перекрывает кнопку при ${width}px`);
      const date = table.getByRole("cell", { name: row.date, exact: true });
      await date.scrollIntoViewIfNeeded();
      assert.ok(await date.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), `Недоступна дата при ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Горизонтальная прокрутка при ${width}px`);
      if (process.env.SHOTS) await page.screenshot({ fullPage: true, path: path.join(process.env.SHOTS, `organizer-${width}.png`) });
    }
    assert.deepEqual(unexpected, [], "Неожиданные запросы API");
    console.log("Кабинет: выбор, доступ, пагинация, экспорт и три ширины экрана проверены.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
