const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const originals = require("../../../infra/source/events.json");

const phase = process.argv[2];
const base = process.env.WEB_URL || "https://web.eventhub.test";
const ids = ["print-studio", "city-archive"];
const translated = ["Print Studio Workshop", "City Archive Live"];
const starts = ["2027-03-20T14:00:00+07:00", "2027-03-27T16:00:00+05:00"];

async function open(page, path, lang) {
  const response = await page.goto(new URL(path, base).href);
  assert.equal(response.status(), 200, path);
  const source = await response.text();
  assert.equal(
    await page.evaluate(
      (html) => new DOMParser().parseFromString(html, "text/html").documentElement.lang,
      source,
    ),
    lang,
    path,
  );
}

async function checkContent(scope, heading, i, lang) {
  const ru = originals.find((e) => e.id === ids[i]).title;
  const fallback = lang === "en" && i === 0 && phase === "before";
  if (fallback) {
    assert.equal(await heading.locator("[lang=ru]").innerText(), ru);
    assert.match(await heading.innerText(), /Russian/i);
  } else {
    assert.equal(await heading.innerText(), lang === "ru" ? ru : translated[i]);
  }
  const time = scope.locator("time").first();
  assert.equal(Date.parse(await time.getAttribute("datetime")), Date.parse(starts[i]));
  const zone = i === 0 ? "Asia/Novosibirsk" : "Europe/Moscow";
  const inSchedule = await scope.evaluate((el) => el.tagName === "LI");
  const formatted = new Intl.DateTimeFormat(
    inSchedule ? lang : lang === "en" ? "en-GB" : "ru-RU",
    inSchedule
      ? {
          timeZone: zone,
          hourCycle: "h23",
          hour: "2-digit",
          minute: "2-digit",
          timeZoneName: "shortOffset",
        }
      : { timeZone: zone, dateStyle: "long", timeStyle: "short" },
  ).format(new Date(starts[i]));
  const normalize = (s) => s.replace(/[\s\u00a0\u202f]+/g, " ").trim();
  if (inSchedule || i !== 0)
    assert.equal(
      normalize(await time.innerText()),
      normalize(inSchedule ? formatted.replace("GMT", "UTC") : formatted),
    );
  else {
    const instant = new Date(starts[i]);
    const date = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", {
      timeZone: zone,
      day: "numeric",
      month: "long",
    }).format(instant);
    const clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(instant);
    assert.equal(
      normalize(await time.innerText()),
      `${date} ${instant.getUTCFullYear()}, ${clock} UTC+7`,
    );
    assert.equal(await time.getAttribute("title"), zone);
  }
  if (!inSchedule)
    assert.match(
      await scope.innerText(),
      i === 0 ? /Новосибирск|Novosibirsk/i : lang === "en" ? /Moscow time/i : /Московское время/i,
    );
}

async function session(page) {
  return page.evaluate(
    async () =>
      (
        await fetch("https://api.eventhub.test/api/v1/me/events", {
          credentials: "include",
          cache: "no-store",
        })
      ).status,
  );
}

async function run() {
  assert.ok(["before", "after", "seed"].includes(phase), "Укажите фазу before, after или seed");
  if (phase === "before") assert.ok(process.env.TEST_PASSWORD, "Нужен TEST_PASSWORD");
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  const fresh = (lang) =>
    browser.newPage({
      locale: lang === "en" ? "ru-RU" : "en-US",
      timezoneId: "Asia/Vladivostok",
      ignoreHTTPSErrors: true,
    });
  try {
    if (phase === "seed") {
      for (const lang of ["ru", "en"]) {
        const page = await fresh(lang);
        const url = `/?lang=${lang}&city=${encodeURIComponent("Казань")}&sort=start`;
        await open(page, url, lang);
        assert.equal(await page.locator("[name=city]").inputValue(), "Казань");
        const links = page.locator(".catalog h4 a");
        assert.equal(await links.count(), 1);
        assert.equal(
          new URL(await links.first().getAttribute("href"), base).pathname,
          "/events/print-studio",
        );
        await links.first().click();
        await page
          .getByRole("heading", { level: 1 })
          .filter({ hasText: originals[0].title })
          .waitFor();
        assert.equal(await page.locator("html").getAttribute("lang"), lang);
        await page.close();
      }
      console.log(
        "Исходные данные Битрикса: русская и английская подборки, карточка и язык проверены.",
      );
      return;
    }
    for (const lang of ["ru", "en"]) {
      const page = await fresh(lang);
      const path = `/?lang=${lang}`;
      if (lang === "ru") {
        await open(page, "/", "ru");
        await page.getByRole("heading", { name: "Расписание встреч", exact: true }).waitFor();
        await open(page, "/events/city-archive", "ru");
        await page
          .getByRole("heading", { name: originals.find((e) => e.id === ids[1]).title })
          .waitFor();
      }
      await open(page, path, lang);
      const links = page.locator(".catalog h4 a");
      assert.deepEqual(
        await links.evaluateAll((items) => items.map((a) => new URL(a.href).pathname)),
        ids.map((id) => `/events/${id}`),
      );
      for (const [i, id] of ids.entries()) {
        const row = page
          .locator("main li")
          .filter({ has: page.locator(`a[href^="/events/${id}"]`) });
        await checkContent(row, row.getByRole("link"), i, lang);
        const card = `/events/${id}?lang=${lang}`;
        await row.getByRole("link").click();
        await page.waitForURL(base + card);
        const main = page.getByRole("main");
        const checkCard = async () => {
          await main
            .getByRole("heading", { name: lang === "en" ? "Program" : "Программа", exact: true })
            .waitFor();
          await checkContent(main, main.getByRole("heading", { level: 1 }), i, lang);
        };
        await checkCard();
        await open(page, card, lang);
        await checkCard();
        await main
          .getByRole("link", { name: lang === "en" ? "Back to events" : "К расписанию" })
          .click();
        await page.waitForURL(
          (url) =>
            url.origin === base &&
            url.pathname === "/" &&
            (url.searchParams.get("lang") ?? "ru") === lang,
        );
        await page
          .getByRole("heading", {
            name: lang === "en" ? "Event schedule" : "Расписание встреч",
            exact: true,
          })
          .waitFor();
        await open(page, path, lang);
      }

      // Общая ссылка: адрес, а не cookie или язык браузера, восстанавливает подборку.
      const q = lang === "en" ? "Archive" : "архив";
      const form = page.getByRole("search");
      await form.locator("[name=q]").fill(q);
      await form
        .getByRole("combobox", { name: lang === "en" ? "City" : "Город", exact: true })
        .click();
      await page
        .getByRole("option", { name: lang === "en" ? "Online" : "Онлайн", exact: true })
        .click();
      await form.locator("#catalog-dates button").click();
      await page
        .getByLabel(lang === "en" ? "Date from" : "Дата с", { exact: true })
        .fill("2027-03-27");
      await page.keyboard.press("Escape");
      await form.getByRole("button", { name: lang === "en" ? "Search" : "Найти" }).click();
      await page.waitForURL((url) => url.searchParams.get("q") === q);
      const url = page.url();
      const copy = await fresh(lang);
      await open(copy, url, lang);
      for (const p of [page, copy]) {
        for (const [key, value] of Object.entries({
          q,
          city: "online",
          from: "2027-03-27",
          lang,
        })) {
          assert.equal(new URL(p.url()).searchParams.get(key), value);
          assert.equal(await p.locator(`form [name="${key}"]`).inputValue(), value);
        }
        assert.deepEqual(await p.locator(".catalog h4 a").allTextContents(), [
          lang === "en" ? translated[1] : originals.find((e) => e.id === ids[1]).title,
        ]);
      }
      await copy
        .getByRole("button", { name: lang === "en" ? "Reset filters" : "Сбросить фильтры" })
        .click();
      await copy.waitForURL(base + path);
      assert.equal(await copy.locator("[name=q]").inputValue(), "");
      await copy.close();
      await page.close();
    }
    if (phase === "before") {
      const page = await fresh("en");
      const card = "/events/city-archive?lang=en&from=catalog#program";
      await open(page, card, "en");
      assert.equal(await session(page), 401);
      const login = page.locator("main").getByRole("link", { name: "Sign in", exact: true });
      await page.waitForFunction(
        (path) =>
          [...document.querySelectorAll("a[href]")].some(
            (a) => new URL(a.href).searchParams.get("returnTo") === path,
          ),
        card,
      );
      await login.click();
      await page.waitForURL((url) => url.origin === base && url.pathname === "/login");
      assert.equal(new URL(page.url()).origin, base);
      assert.equal(new URL(page.url()).pathname, "/login");
      await page.getByLabel("Email").fill("reader@example.invalid");
      await page.getByLabel("Пароль").fill(process.env.TEST_PASSWORD);
      await page.getByRole("button", { name: "Войти", exact: true }).click();
      await page.waitForURL(base + card);
      await page.getByRole("heading", { name: translated[1], exact: true }).waitFor();
      assert.equal(await session(page), 200);
    }
    console.log(`Фаза ${phase}: проверки пройдены.`);
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
