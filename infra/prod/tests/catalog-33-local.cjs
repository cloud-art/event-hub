const assert = require("node:assert/strict");
const { chromium } = require("/opt/node_modules/playwright-core");
const event = require("./catalog-33-boundary.cjs");
const { WEB_URL: web, FIXTURE_URL: fixture, API_BASE_URL: api } = process.env;
const zones = ["Europe/Kaliningrad", "Asia/Vladivostok"];
const ids = ["print-studio", "city-archive"];
const report = { image: process.env.WEB_IMAGE_ID, rows: [] };
const headingOnly = process.argv.includes("--heading");
async function observe(label, fn) {
  try { const data = await fn(); report.rows.push({ label, ...data }); }
  catch (e) { report.rows.push({ label, status: "пробел", error: e.message.split("\n")[0].replace(/eh33-[0-9a-f]+/g, "audit") }); }
}
function compare(actual, expected) {
  return { actual, expected, status: JSON.stringify(actual) === JSON.stringify(expected) ? "факт" : "расхождение" };
}
function cards(html) {
  const doc = html == null ? document : new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll(".catalog h4 a")].map(a => new URL(a.getAttribute("href"), "http://site").pathname.split("/").pop());
}
(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  report.chromium = browser.version();
  async function session(zone, fn, mobile = false) {
    const ctx = await browser.newContext({ timezoneId: zone, locale: "ru-RU", viewport: { width: mobile ? 320 : 1000, height: 800 } });
    try { const p = await ctx.newPage(); p.setDefaultTimeout(5000); return await fn(p); }
    finally { await ctx.close(); }
  }
  try {
    const range = { from: "2027-03-01", to: "2027-03-31", sort: "start" };
    const title = "Студия печатной графики";
    for (const [lang, q, expected] of [["ru", "встреча", ids], ["en", "встреча", ids],
      ["en", title, [ids[0]]], ["en", `${title} (in Russian)`, []]]) {
      if (headingOnly && q !== title) continue;
      await observe(`1 ${lang}: ${q}`, async () => {
        const query = new URLSearchParams({ ...range, lang, q });
        const response = await fetch(`${api}/api/v1/events?${query}`, { signal: AbortSignal.timeout(6000) });
        assert.equal(response.status, 200);
        const rows = await response.json();
        const actual = { api: rows.map(e => e.id), html: [], sessions: [] };
        const titles = [], headings = [];
        for (const zone of zones) await session(zone, async p => {
          const r = await p.goto(`${web}/?${query}`);
          assert.equal(r.status(), 200);
          const source = await r.text();
          actual.html.push(await p.evaluate(cards, source));
          actual.sessions.push(await p.evaluate(cards));
          titles.push(await p.locator(".catalog h4 a").allInnerTexts());
          for (const [k,v] of query) assert.equal(await p.locator(`form [name="${k}"]`).inputValue(), v);
          if (q === title) {
            await p.locator(".catalog h4 a").click();
            await p.waitForURL(u => u.pathname === "/events/print-studio");
            const h = p.locator("main h1");
            headings.push({ text: await h.textContent(), label: await h.locator("small").innerText() });
          }
        });
        const checked = compare(actual, { api: expected, html: [expected, expected], sessions: [expected, expected] });
        if (headings.some(h => h.text.trim() !== `${title} (in Russian)` || h.label !== "(in Russian)")) checked.status = "расхождение";
        return { ...checked,
          starts: rows.map(e => e.startsAt), titles, headings, source: "Symfony, опубликованные записи Битрикса",
          ...(q.endsWith("(in Russian)") ? { interpretation: "Сравнение с поиском без суффикса; обязанность игнорировать пометку не установлена." } : {}) };
      });
    }
    console.error("1: поиск закончен");
    if (headingOnly) { console.log(JSON.stringify(report)); return; }
    for (const zone of zones) for (const lang of ["ru", "en"]) await session(zone, async p => {
      await p.route("https://audit.invalid/**", async route => {
        const path = new URL(route.request().url()).pathname;
        const payload = { "/api/v1/me/events": { events: [event] }, "/api/v1/me/navigation": { organizer: true },
          "/api/v1/organizer/events": { events: [{ id: event.id, title: event.title, summary: { ...event, occupied: 1 } }] },
          "/api/v1/organizer/events/audit-boundary/participants": { participants: [], hasMore: false } }[path];
        await route.fulfill({ status: payload ? 200 : 404, json: payload ?? null });
      });
      for (const path of ["/", `/events/${event.id}`, "/me/events", "/organizer/events"]) await observe(`2 ${zone} ${lang} ${path}`, async () => {
        assert.equal((await p.goto(`${fixture}${path}?lang=${lang}`)).status(), 200);
        const t = p.locator(`${path === "/" ? ".catalog li" : "main"} time[datetime="${event.startsAt}"]`).first();
        const text = (await t.innerText()).replace(/\s+/g, " ");
        const day = lang === "en" ? "1 March" : "1 марта";
        const dateOK = path === "/" ? await p.locator(".catalog h2 time").getAttribute("datetime") === "2027-03-01" : text.includes(day);
        let local = null, localOK = true;
        if (path === "/me/events") {
          local = await p.getByText(/Ваше время:|Your time:/).innerText();
          const east = zone === zones[1];
          localOK = local.includes(zone) && local.includes(east ? "00:15" : "16:15") &&
            local.includes(`${east ? 2 : 1} ${lang === "en" ? "March" : "марта"}`);
        }
        return { source: "тестовые ответы, не Symfony", text, local, status: dateOK && text.includes("17:15") && localOK ? "факт" : "расхождение" };
      });
    });
    console.error("2: граница суток закончена");
    for (const percent of [100, 200]) await observe(`3 клавиатура 320 px ${percent}%`, async () => session(zones[0], async p => {
      const steps = [], transitions = [];
      async function snapshot(action) {
        transitions.push(await p.evaluate(action => {
          const el = document.activeElement;
          return { action, url: location.pathname + location.search + location.hash, history: history.length,
            focus: [el.tagName, el.id, el.getAttribute("name")].filter(Boolean).join(":"), focusVisible: el.matches(":focus-visible"),
            width: document.documentElement.scrollWidth };
        }, action));
      }
      await p.addInitScript(size => document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", size + "%", "important")), percent);
      async function tab(selector) {
        for (let i = 0; i < 110; i++) {
          if (await p.evaluate(s => document.activeElement.matches(s), selector)) {
            const evidence = await p.evaluate(() => {
              const el = document.activeElement, box = el.getBoundingClientRect(), style = getComputedStyle(el);
              const parent = el.closest("li");
              return { visible: el.matches(":focus-visible") && (style.outlineStyle !== "none" || style.boxShadow !== "none" ||
                (parent && getComputedStyle(parent).outlineStyle !== "none")),
                fits: box.left >= 0 && box.right <= innerWidth, width: document.documentElement.scrollWidth };
            });
            steps.push({ selector, ...evidence }); return;
          }
          await p.keyboard.press("Tab");
        }
        throw Error("Tab: " + selector);
      }
      const enter = () => p.keyboard.press("Enter");
      try {
        await p.goto(`${web}/?lang=ru`);
        await tab("#catalog-dates summary"); await enter();
        await tab(".calendar-enhanced button[aria-label]:not([title])"); await enter(); await enter();
        const date = await p.locator("[name=from]").inputValue();
        assert.ok(date && date === await p.locator("[name=to]").inputValue());
        await tab("[aria-controls=catalog-extra-filters]"); await enter();
        await tab("[name=seats]"); await p.keyboard.press("Space");
        assert.ok(await p.locator("[name=seats]").isChecked());
        await tab("[name=q]"); await p.keyboard.type("audit-no-matches-33");
        await Promise.all([p.waitForNavigation(), enter()]);
        assert.equal(new URL(p.url()).searchParams.get("from"), date);
        assert.equal(new URL(p.url()).searchParams.get("seats"), "1");
        await p.getByRole("status").filter({ hasText: "По заданным условиям ничего не найдено." }).waitFor();
        await snapshot("После отправки");
        assert.equal(await p.locator(".catalog h4 a, main [role=alert]").count(), 0);
        const empty = p.url();
        await tab("form a"); await Promise.all([p.waitForNavigation(), enter()]);
        assert.equal(await p.locator("[name=q]").inputValue(), "");
        assert.ok(await p.locator(".catalog h4 a").count() >= 2);
        await snapshot("После сброса");
        await p.keyboard.press("Alt+ArrowLeft");
        const keyboardBack = await p.waitForURL(empty, {timeout: 2000}).then(() => true, () => false);
        await snapshot(keyboardBack ? "Alt+Left вернул" : "Alt+Left: таймаут");
        if (!keyboardBack) {
          await p.goBack(); await snapshot("Контроль goBack");
          assert.equal(p.url(), empty);
        }
        await p.getByRole("status").filter({ hasText: "ничего не найдено" }).waitFor();
        await tab("form a"); await Promise.all([p.waitForNavigation(), enter()]);
        await tab("[name=q]"); await p.keyboard.insertText("графики");
        await Promise.all([p.waitForNavigation(), enter()]);
        assert.deepEqual(await p.evaluate(cards), [ids[0]]);
        await tab(".catalog h4 a");
        await Promise.all([p.waitForURL(u => u.pathname === "/events/print-studio"), enter()]);
        await tab('main a[href^="/?"]');
        await Promise.all([p.waitForURL(u => u.pathname === "/" && u.searchParams.get("q") === "графики"), enter()]);
        assert.equal(await p.locator("[name=q]").inputValue(), "графики");
        assert.deepEqual(await p.evaluate(cards), [ids[0]]);
        await snapshot("После возврата по ссылке карточки");
        return { status: steps.every(v => v.visible && v.fits && v.width <= 320) ? "факт" : "расхождение", date, steps, returned: true,
          transitions, keyboardBack, fontPx: await p.evaluate(() => getComputedStyle(document.documentElement).fontSize) };
      } catch (e) { await snapshot("Место остановки"); return { status: "пробел", steps, transitions, error: e.message.split("\n")[0] }; }
    }, true));
    console.error("3: клавиатура закончена");
  } finally { await browser.close(); }
  console.log(JSON.stringify(report, null, 2));
  if (report.rows.some(r => r.status !== "факт")) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 2; });
