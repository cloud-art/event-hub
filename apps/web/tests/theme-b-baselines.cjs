const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createServer } = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const runtime =
  process.env.PLAYWRIGHT_CORE || path.dirname(require.resolve("playwright-core/package.json"));
const { chromium } = require(runtime);
const { PNG } = require(path.join(runtime, "lib/utilsBundle.js"));
const baseline = path.resolve(
  __dirname,
  "../../../openspec/changes/align-theme-b-with-client-requirements/review/baseline",
);

function compare(expected, actual, width) {
  for (const image of [actual, expected]) {
    assert.equal(image.width, width);
    assert.equal(image.height, width === 390 ? 844 : 900);
  }
  const diff = new PNG({ width, height: expected.height });
  let changed = 0;
  for (let i = 0; i < diff.data.length; i += 4) {
    const same = expected.data.readUInt32BE(i) === actual.data.readUInt32BE(i);
    if (!same) changed++;
    diff.data.writeUInt32BE(same ? 0xffffffff : 0xb00046ff, i);
  }
  return { changed, diff };
}

(async () => {
  const root = path.resolve(__dirname, "../../..");
  if (process.argv.includes("--render-control")) {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    });
    try {
      for (const width of [390, 1280]) {
        const page = await browser.newPage({
          viewport: { width, height: width === 390 ? 844 : 900 },
          timezoneId: "Europe/Moscow",
          locale: "ru-RU",
          reducedMotion: "reduce",
        });
        await page.goto(`file://${root}/prototypes/themes/b/catalog-edition.html`);
        await page.evaluate(() => document.fonts.ready);
        const ref = PNG.sync.read(
          await fs.readFile(path.join(baseline, `eh-theme-b-catalog-${width}.png`)),
        );
        const frame = PNG.sync.read(
          await page.screenshot({ path: path.join(process.env.SHOTS, `control-${width}.png`) }),
        );
        const { diff, changed } = compare(ref, frame, width);
        await fs.writeFile(
          path.join(process.env.SHOTS, `control-${width}-diff.png`),
          PNG.sync.write(diff),
        );
        console.log(`Контроль исходного каталога: ${width}px, различий: ${changed}`);
        if (changed) process.exitCode = 1;
        await page.close();
      }
    } finally {
      await browser.close();
    }
    return;
  }
  if (process.argv.includes("--negative-control")) {
    const original = await fs.readFile(path.join(baseline, "eh-theme-b-catalog-390.png"));
    const copy = PNG.sync.read(original);
    copy.data[0] ^= 255;
    assert.equal(
      compare(PNG.sync.read(original), copy, 390).changed,
      0,
      "Контроль: изменённый кадр",
    );
    return;
  }
  const rows = vm.runInNewContext(
    `${await fs.readFile(path.join(root, "prototypes/reference-events.js"), "utf8")}\nrows`,
  );
  const source = JSON.parse(await fs.readFile(path.join(root, "infra/source/events.json")));
  const events = rows.map(([day, city, time, zone, title, venue, , id, illustration, theme]) => ({
    ...source.find((e) => e.id === (city === "Казань" ? "print-studio" : "city-archive")),
    id,
    title,
    city,
    venue,
    theme: theme || (city === "Казань" ? "Печать" : "История"),
    catalogPoster:
      illustration === "press.svg" ? "press" : illustration === "plan.svg" ? "plan" : null,
    startsAt: `2027-03-${day}T${time}:00+0${zone.slice(-1)}:00`,
    format: "onsite",
    price: id === "print-studio" ? "0.00" : id === "print-studio-repeat" ? "125.00" : null,
  }));
  const web = process.env.WEB_URL;
  const port = Number(new URL(process.env.ACCOUNT_API_ORIGIN).port);
  const own = "guest@example.test";
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const participants = Array.from({ length: 136 }, (_, n) => ({
    id: uuid(n + 1),
    name: `Участник ${n + 1}`,
    email: `person${n + 1}@example.test`,
    status: (n + 1) % 20 ? "Подтверждена" : "Отменена",
    date: "15.03",
  }));
  let member = false,
    staff = false,
    held = false,
    checkouts = 0,
    cancels = 0;
  const api = createServer(async (req, res) => {
    const url = new URL(req.url, web),
      p = url.pathname.replace(/^\/api\/v1/, "");
    const reply = (data, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": web,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers": "content-type, idempotency-key",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      });
      res.end(JSON.stringify(data));
    };
    if (req.method === "OPTIONS") return reply({}, 204);
    if (req.method === "DELETE") {
      cancels++;
      return reply({}, 405);
    }
    if (member && req.method === "POST" && p === "/events/print-studio-repeat/paid-checkout") {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const { participants: submitted } = JSON.parse(Buffer.concat(body));
      if (
        held ||
        !req.headers["idempotency-key"] ||
        submitted?.length !== 1 ||
        submitted[0].email !== own ||
        submitted[0].name !== "Демоучастник" ||
        submitted[0].mode !== "hall"
      )
        return reply({}, 409);
      checkouts++;
      held = true;
      return reply({
        groupId: uuid(1),
        status: "awaiting_payment",
        confirmationUrl: "https://gateway.invalid/existing",
      });
    }
    if (req.method === "POST" && p === "/sessions/browser") {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const credentials = JSON.parse(Buffer.concat(body));
      member = credentials.email === own && credentials.password === "demo-password";
      return reply({}, member ? 204 : 401);
    }
    if (
      staff &&
      req.method === "POST" &&
      p === "/organizer/events/sample/exports" &&
      url.searchParams.get("includeCancelled") === "1"
    )
      return reply({ id: "filtered", state: "ready" });
    if (staff && req.method === "GET" && p === "/organizer/events/sample/exports/filtered/file") {
      res.writeHead(200, {
        "Content-Type": "text/csv",
        "Access-Control-Allow-Origin": web,
        "Access-Control-Allow-Credentials": "true",
      });
      return res.end(
        "\uFEFFИмя;Email;Статус;Дата записи\r\n" +
          participants
            .map((row) => [row.name, row.email, row.status, row.date].join(";"))
            .join("\r\n"),
      );
    }
    if (req.method !== "GET") return reply({}, 405);
    if (p === "/me/navigation")
      return reply(
        member
          ? { organizer: staff, identity: { email: staff ? "organizer@example.test" : own } }
          : {},
        member ? 200 : 401,
      );
    if (p === "/events") {
      const city = url.searchParams.get("city");
      return reply(city ? events.filter((event) => event.city === city) : events);
    }
    const event = events.find((e) => e.id === p.split("/")[2]);
    if (event && p === `/events/${event.id}`) return reply(event);
    if (p.endsWith("/availability")) return reply({ remaining: 1 });
    if (p.endsWith("/registration-access") && !member) return reply({}, 401);
    if (p.endsWith("/registration-access"))
      return reply(
        event?.price === "125.00"
          ? {
              available: true,
              format: "onsite",
              kind: "paid",
              price: event.price,
              bookerEmail: own,
            }
          : { available: true, format: "onsite" },
      );
    if (p === "/me/events")
      return reply({
        events: [events[0], events[2]].map((e) => ({
          ...e,
          isBooker: e === events[0],
          isParticipant: true,
          cancellableOwnSeatId: e === events[0] ? uuid(21) : uuid(22),
          ...(e === events[0] ? { freeParticipation: true } : {}),
          ...(e === events[2] ? { invitationSource: "peer@example.test" } : {}),
          payments: [],
        })),
        historyEvents: [],
      });
    if (p === "/me/events/print-studio" && member)
      return reply({
        ...events[0],
        isParticipant: true,
        isBooker: true,
        payments: [],
        registrations: [{ id: uuid(21), email: own, canCancel: true }],
      });
    if (p === "/me/events/print-studio-repeat" && held && member)
      return reply({
        ...events[1],
        isBooker: true,
        isParticipant: false,
        cancellableOwnSeatId: null,
        registrations: [],
        holds: [
          {
            id: uuid(1),
            status: "awaiting_payment",
            expiresAt: "2027-03-20T10:15:00Z",
            amount: "125.00",
            members: [{ name: "Демоучастник", email: own }],
            canWithdraw: true,
            paymentUrl: "https://gateway.invalid/existing",
          },
        ],
      });
    if (p === "/organizer/events" && staff)
      return reply({
        events: [
          {
            id: "sample",
            title: "Студия печатной графики · 136 записей",
            summary: {
              ...events[1],
              occupied: participants.filter((p) => p.status === "Подтверждена").length,
            },
          },
        ],
      });
    if (p === "/organizer/events/sample/participants" && staff) {
      const list = url.searchParams.has("includeCancelled")
        ? participants
        : participants.filter((p) => p.status === "Подтверждена");
      return reply({
        participants: list.slice(0, 100),
        hasMore: true,
        total: list.length,
        cancelledTotal: list.filter((row) => row.status === "Отменена").length,
      });
    }
    return reply({}, 404);
  });
  api.listen(port, "127.0.0.1");
  await once(api, "listening");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const out = await fs.mkdtemp(path.join(process.env.SHOTS, "theme-b-"));
    console.log("Результаты:", out);
    const results = {};
    for (const [width, en] of [
      [390, false],
      [1280, false],
      [390, true],
      [1280, true],
    ]) {
      const lang = en ? "en" : "ru";
      const url = (pathname) => `${web}${pathname}?lang=${lang}`;
      const page = await browser.newPage({
        viewport: { width, height: width === 390 ? 844 : 900 },
        timezoneId: "Europe/Moscow",
        locale: en ? "en-GB" : "ru-RU",
        reducedMotion: "reduce",
      });
      page.on("requestfailed", (request) => {
        if (request.isNavigationRequest() && request.failure()?.errorText !== "net::ERR_ABORTED")
          console.error(
            `Ошибка перехода ${lang} ${width}px: ${request.url()} (${request.failure()?.errorText})`,
          );
      });
      page.setDefaultTimeout(7500);
      async function shot(name) {
        await page.evaluate(() => document.fonts.ready);
        await page
          .locator("main img")
          .evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${name} ${width}px`,
        );
        if (en) return;
        const key = `${name}-${width}`;
        if (process.argv.includes("--geometry")) {
          const layout = await require("./theme-b-geometry.cjs")(browser, page, root, name);
          if (layout)
            await fs.writeFile(
              path.join(out, `${key}-layout.json`),
              JSON.stringify(layout, null, 2),
            );
        }
        const actual = await page.screenshot({
          path: path.join(out, `${key}.png`),
          animations: "disabled",
        });
        const original = await fs.readFile(path.join(baseline, `eh-theme-b-${key}.png`));
        const { changed, diff } = compare(PNG.sync.read(original), PNG.sync.read(actual), width);
        results[key] = changed;
        await fs.writeFile(path.join(out, `${key}-diff.png`), PNG.sync.write(diff));
        await fs.writeFile(path.join(out, "pixels.json"), JSON.stringify(results, null, 2));
      }
      member = false;
      staff = false;
      held = false;
      checkouts = 0;
      cancels = 0;
      await page.goto(url("/"));
      const first = page.locator("main a[href^='/events/print-studio']").first();
      await first.waitFor();
      await page
        .getByRole("banner")
        .getByRole("link", { name: en ? "Sign in" : "Войти", exact: true })
        .waitFor();
      assert.equal(
        await page
          .getByRole("banner")
          .getByRole("link", { name: en ? "My events" : "Мои мероприятия" })
          .count(),
        0,
      );
      assert.match(await page.locator(".catalog li time").first().innerText(), /10:00\s+UTC\+3/);
      await shot("catalog");
      const strip = page.getByRole("region", { name: en ? "Event posters" : "Афиши мероприятий" });
      const posters = strip.getByRole("link");
      assert.equal(await posters.count(), 2);
      assert.equal(
        new URL(await posters.nth(1).getAttribute("href"), web).pathname,
        "/events/city-archive",
      );
      const box = await strip.boundingBox();
      const drag = async (direction) => {
        const x = box.x + box.width * (direction > 0 ? 0.85 : 0.15),
          y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - direction * box.width * 0.7, y, { steps: 12 });
        await page.mouse.up();
      };
      await drag(1);
      await page.waitForFunction(
        () => {
          const strip = document.querySelector(".poster-strip"),
            second = strip.querySelectorAll("a")[1].getBoundingClientRect(),
            viewport = strip.getBoundingClientRect();
          return Math.abs(second.left + second.right - viewport.left - viewport.right) <= 2;
        },
        undefined,
        { timeout: 5000 },
      );
      await drag(-1);
      assert.equal(new URL(page.url()).pathname, "/");
      const toggle = page.locator("#catalog-dates button");
      await toggle.click();
      await page.getByLabel(en ? "Date from" : "Дата с", { exact: true }).waitFor();
      const picker = page.getByRole("dialog", { name: en ? "Dates" : "Даты" });
      await picker.getByRole("button", { name: en ? "Month" : "Месяц", exact: true }).click();
      await picker
        .getByRole("button", { pressed: false })
        .filter({ hasText: /^(Feb|фев)/i })
        .click();
      assert.equal(await page.locator("[name=to]").inputValue(), "2027-02-28");
      await toggle.click();
      await picker.getByRole("button", { name: en ? "Year" : "Год", exact: true }).click();
      await picker.getByRole("button", { name: "2028", exact: true }).click();
      assert.equal(await page.locator("[name=from]").inputValue(), "2028-01-01");
      assert.equal(await page.locator("[name=to]").inputValue(), "2028-12-31");
      await toggle.click();
      await picker.getByRole("button", { name: en ? "Dates" : "Даты", exact: true }).click();
      await picker.locator('[data-day="2027-03-27"] button').click();
      await picker.locator('[data-day="2027-03-20"] button').click();
      await page.getByRole("combobox", { name: en ? "City" : "Город", exact: true }).click();
      await page.getByRole("option", { name: /Казань|Kazan/ }).click();
      await page
        .getByRole("search")
        .getByRole("button", { name: en ? "Search" : "Найти", exact: true })
        .click();
      await page.waitForURL(
        (u) =>
          u.searchParams.get("from") === "2027-03-20" && u.searchParams.get("to") === "2027-03-27",
      );
      const selection = new URL(page.url());
      assert.equal(selection.searchParams.get("city"), "Казань");
      await page.waitForFunction(() => document.querySelectorAll(".catalog li").length === 2);
      await first.click();
      await page
        .getByRole("link", { name: en ? "Back to events" : "К расписанию", exact: true })
        .click();
      await page.waitForURL((u) =>
        ["lang", "from", "to", "city"].every(
          (k) => u.searchParams.get(k) === selection.searchParams.get(k),
        ),
      );
      await page.waitForFunction(() => document.querySelectorAll(".catalog li").length === 2);
      assert.equal(
        await page.locator(".catalog").getByRole("link", { name: events[2].title }).count(),
        0,
      );
      await first.click();
      const signIn = page
        .locator("main")
        .getByRole("link", { name: en ? "Sign in" : "Войти", exact: true });
      await signIn.waitFor();
      assert.match(await page.locator("main dl time").first().innerText(), /10:00 UTC\+3$/);
      await shot("event");
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth
          ? []
          : [
              document.documentElement.scrollWidth,
              ...[...document.body.querySelectorAll("*")]
                .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
                .map(
                  (el) =>
                    `${el.tagName}: ${(el.textContent || "").slice(0, 40)} (${el.getBoundingClientRect().right})`,
                )
                .slice(0, 12),
            ],
      );
      assert.deepEqual(overflow, [], `Карточка, ${lang}, ${width}, текст 200%`);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
      await signIn.click();
      await page.getByLabel("Email").fill(own);
      await page.getByLabel(en ? "Password" : "Пароль").fill("demo-password");
      await page.getByRole("heading", { name: en ? "Sign in" : "Вход", exact: true }).click();
      await shot("guest");
      await page.getByRole("button", { name: en ? "Sign in" : "Войти", exact: true }).click();
      await page.waitForURL((u) => u.pathname === "/events/print-studio");
      assert.equal(member, true);
      await page.goto(url("/events/print-studio-repeat"));
      await page.getByRole("button", { name: en ? "Register" : "Записаться", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(en ? "Name" : "Имя", { exact: true }).fill("Демоучастник");
      await dialog
        .getByRole("button", { name: en ? "Add participant" : "Добавить участника" })
        .click();
      await dialog.evaluate((el) => {
        el.scrollTop = 0;
      });
      await dialog.getByText(events[1].title, { exact: false }).waitFor();
      assert.equal(await dialog.evaluate((el) => el.contains(document.activeElement)), true);
      assert.match(await dialog.locator("[aria-live=polite]").innerText(), /250[.,]00/);
      await shot("group");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      const register = page.getByRole("button", {
        name: en ? "Register" : "Записаться",
        exact: true,
      });
      assert.equal(await register.evaluate((el) => el === document.activeElement), true);
      await register.press("Enter");
      assert.equal(
        await dialog
          .getByLabel(en ? "Name" : "Имя", { exact: true })
          .first()
          .inputValue(),
        "Демоучастник",
      );
      assert.equal(await dialog.locator("fieldset").count(), 2);
      const addParticipant = dialog.getByRole("button", {
        name: en ? "Add participant" : "Добавить участника",
      });
      for (let count = 2; count < 10; count++) await addParticipant.click();
      assert.equal(await dialog.locator("fieldset").count(), 10);
      assert.equal(await addParticipant.isDisabled(), true);
      await dialog.locator("fieldset").last().getByLabel("Email").fill("tenth@example.test");
      await dialog.locator("button[type=submit]").scrollIntoViewIfNeeded();
      assert.equal(
        await dialog.locator("button[type=submit]").evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
        true,
      );
      for (let count = 10; count > 2; count--)
        await dialog.locator("fieldset").last().getByRole("button").click();
      await dialog.getByRole("checkbox").uncheck();
      assert.equal(await dialog.locator("fieldset").count(), 1);
      assert.match(await dialog.locator("[aria-live=polite]").innerText(), /125[.,]00/);
      assert.equal(await dialog.getByLabel("Email").inputValue(), "");
      await dialog.getByRole("checkbox").check();
      assert.equal(await dialog.getByLabel("Email").inputValue(), own);
      assert.equal(
        await dialog.getByLabel(en ? "Name" : "Имя", { exact: true }).inputValue(),
        "Демоучастник",
      );
      await dialog.locator("button[type=submit]").click();
      await page
        .locator("main")
        .getByRole("link", { name: en ? "My events" : "Мои мероприятия", exact: true })
        .click();
      await page
        .getByRole("link", { name: en ? "Continue to payment" : "Перейти к оплате" })
        .waitFor();
      await page.getByText(`Демоучастник · ${own}`, { exact: true }).waitFor();
      assert.equal(
        await page.getByRole("heading", { name: en ? "Program" : "Программа" }).count(),
        0,
      );
      await shot("paid");
      assert.equal(
        await page
          .getByRole("link", { name: en ? "Continue to payment" : "Перейти к оплате" })
          .getAttribute("href"),
        `/me/events/print-studio-repeat${en ? "?lang=en" : ""}`,
      );
      await page.route("https://gateway.invalid/existing", (route) =>
        route.fulfill({ contentType: "text/plain", body: "existing" }),
      );
      await page
        .getByRole("link", { name: en ? "Continue to payment" : "Перейти к оплате" })
        .click();
      await page.waitForURL("https://gateway.invalid/existing");
      await page.goBack();
      assert.equal(checkouts, 1, "Продолжение существующей оплаты не создаёт вторую бронь");
      const profile = page.locator("button.site-profile-trigger");
      const panel = page.getByRole("dialog", { name: en ? "Profile" : "Профиль" });
      await profile.focus();
      await profile.press("Enter");
      const logout = panel.getByRole("button", { name: en ? "Sign out" : "Выйти" });
      await logout.waitFor();
      assert.equal(await logout.evaluate((el) => el === document.activeElement), true);
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      assert.equal(await profile.evaluate((el) => el === document.activeElement), true);
      await profile.click();
      await panel.waitFor();
      await page.getByRole("heading", { level: 1 }).click();
      await panel.waitFor({ state: "hidden" });
      await page
        .getByRole("heading", { level: 1, name: en ? "Seat reserved" : "Место забронировано" })
        .waitFor();
      await page
        .locator("main")
        .getByRole("link", { name: en ? "My events" : "Мои мероприятия", exact: true })
        .click();
      await page.getByRole("link", { name: events[2].title }).waitFor();
      await page
        .getByText(`${en ? "Registered by" : "Запись оформил"}: peer@example.test`, { exact: true })
        .waitFor();
      assert.equal(
        await page
          .locator("main")
          .getByRole("button", { name: en ? "Sign out" : "Выйти" })
          .count(),
        0,
      );
      await shot("account");
      await page
        .getByRole("link", { name: en ? "Cancel registration" : "Отменить запись", exact: true })
        .first()
        .click();
      const cancel = page.getByRole("dialog");
      await cancel.getByText(own, { exact: true }).waitFor();
      await cancel
        .getByRole("button", { name: en ? "Keep registration" : "Оставить запись" })
        .click();
      await page.goBack();
      assert.equal(cancels, 0, "Открытие и закрытие подтверждения не отменяет место");
      await page.getByRole("tab", { name: en ? "History" : "История" }).click();
      await page
        .getByText(en ? "No event history yet." : "История мероприятий пока пуста.")
        .waitFor();
      await page.reload();
      await page
        .getByText(en ? "No event history yet." : "История мероприятий пока пуста.")
        .waitFor();
      staff = true;
      await page.goto(url("/organizer/events"));
      await page
        .getByRole("checkbox", { name: en ? /Include canceled/ : /Включить отменённые/ })
        .check();
      await page.getByText("person20@example.test", { exact: true }).waitFor();
      await page
        .getByText(
          en
            ? "Showing 100 of 136, including canceled: 6"
            : "Показано 100 из 136, из них отменённых: 6",
          { exact: true },
        )
        .waitFor();
      await page.getByText(en ? "Occupied seats: 130" : "Занято мест: 130").waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot("organizer");
      await page.getByRole("button", { name: en ? "Prepare CSV" : "Подготовить CSV" }).click();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: en ? "Download CSV" : "Скачать CSV" }).click(),
      ]);
      assert.equal(download.suggestedFilename(), "participants.csv");
      const csv = await fs.readFile(await download.path(), "utf8");
      assert.equal(csv.charCodeAt(0), 0xfeff);
      const [columns, ...rows] = csv
        .slice(1)
        .split("\r\n")
        .map((line) => line.split(";"));
      assert.deepEqual(columns, ["Имя", "Email", "Статус", "Дата записи"]);
      assert.deepEqual(
        rows,
        participants.map((row) => [row.name, row.email, row.status, row.date]),
      );
      await page.close();
      console.log(`Действия семи экранов: ${lang}, ${width}px — прошли`);
    }
    const plain = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 },
    });
    await plain.goto(`${web}/?lang=en&q=archive`);
    await plain.locator("#catalog-dates button[popovertarget]").click();
    assert.equal(await plain.locator("#catalog-dates-panel button").count(), 0);
    await plain.getByLabel("Date from").fill("2027-03-20");
    await plain.getByRole("button", { name: "Search", exact: true }).click();
    await plain.waitForURL(
      (u) => u.searchParams.get("from") === "2027-03-20" && u.searchParams.get("q") === "archive",
    );
    await plain.getByRole("banner").getByRole("link", { name: "Русский" }).click();
    await plain.waitForURL(
      (u) => u.searchParams.get("lang") === "ru" && u.searchParams.get("from") === "2027-03-20",
    );
    await plain.close();
    console.log(
      "Семь экранов, две ширины и локали; календарь, GET без JavaScript, меню сессии, бронь, история и список прошли.",
    );
    assert.equal(Object.keys(results).length, 14);
    assert.deepEqual(
      Object.entries(results).filter(([, changed]) => changed),
      [],
      "Расхождения в полных кадрах (пиксели)",
    );
  } finally {
    await browser.close();
    api.closeAllConnections();
    api.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
