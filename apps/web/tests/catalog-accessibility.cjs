const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 740 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
      locale: "ru-RU",
    });
    page.setDefaultTimeout(15000);
    const base = process.env.WEB_URL || "http://web:3000";
    const selection = `${base}/?lang=ru&sort=start`;
    const response = await page.goto(selection);
    assert.equal(response.status(), 200);
    const card = page.locator(".catalog h4 a").first();
    await card.waitFor();
    const path = await card.getAttribute("href");
    const title = await card.innerText();
    for (const [view, target] of [
      ["каталог", selection],
      ["карточка", new URL(path, base).href],
    ]) {
      if (view === "карточка") await page.waitForURL(target);
      const heading = page.getByRole("heading", { level: 1 });
      await heading.waitFor();
      if (view === "каталог") await page.locator("[aria-controls=catalog-extra-filters]").click();
      const snapshot = await page.locator("main").ariaSnapshot();
      assert(snapshot.includes(view === "каталог" ? "searchbox" : title));
      const metrics = await page.evaluate(() => {
        const fg = getComputedStyle(document.querySelector("main h1")).color;
        const backdrop = (el) => {
          for (; el; el = el.parentElement) {
            const color = getComputedStyle(el).backgroundColor;
            if (color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color;
          }
          return "rgb(255,255,255)";
        };
        const link = getComputedStyle(document.querySelector("main a")).color;
        const lum = (rgb) =>
          rgb
            .match(/\d+/g)
            .slice(0, 3)
            .map((n) => n / 255)
            .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
            .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
        const contrast = (color, el) => {
          const a = lum(color),
            b = lum(backdrop(el));
          return ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2);
        };
        return {
          width: innerWidth,
          scroll: document.documentElement.scrollWidth,
          headingContrast: contrast(fg, document.querySelector("main h1")),
          linkContrast: contrast(link, document.querySelector("main a")),
          domMs: Math.round(performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd),
        };
      });
      assert.equal(metrics.width, 320);
      assert.equal(metrics.scroll, metrics.width);
      assert(Number(metrics.headingContrast) >= 3 && Number(metrics.linkContrast) >= 4.5);
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      const large = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(large, metrics.width);
      if (view === "каталог") {
        await page.locator("#catalog-dates button").click();
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          metrics.width,
        );
        await page.keyboard.press("Escape");
      }
      console.log(JSON.stringify({ view, ...metrics, widthAtDoubleText: large }));
      if (view === "каталог") {
        const query = page.getByRole("searchbox");
        await query.click();
        assert.equal(await query.evaluate((e) => getComputedStyle(e).outlineStyle), "none");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.ok(
          await query.evaluate(
            (e) => e === document.activeElement && getComputedStyle(e).outlineStyle !== "none",
          ),
        );
        for (let i = 0; i < 150 && !(await card.evaluate((e) => e === document.activeElement)); i++)
          await page.keyboard.press("Tab");
        const focus = await card.evaluate((e) => ({
          reached: e === document.activeElement,
          visible: e.matches(":focus-visible"),
          outline: getComputedStyle(e).outlineStyle,
          rowOutline: getComputedStyle(e.closest("li")).outlineStyle,
        }));
        assert.ok(
          focus.reached && focus.visible && focus.outline !== "none" && focus.rowOutline === "none",
          JSON.stringify(focus),
        );
        await page.keyboard.press("Enter");
      }
    }
    // Ответ сервера без исполнения скриптов, не результат внешнего обхода.
    for (const url of [selection, new URL(path, base).href]) {
      const raw = await page.request.get(url, {
        headers: { "User-Agent": "TelegramBot (like TwitterBot)" },
      });
      const html = await raw.text();
      const meta = await page.evaluate(
        ({ html, status, robots }) => {
          const doc = new DOMParser().parseFromString(html, "text/html");
          return {
            status,
            title: doc.title,
            heading: doc.querySelector("main h1")?.textContent,
            description: doc.querySelector("meta[name=description]")?.content ?? null,
            og: Object.fromEntries(
              [...doc.querySelectorAll('meta[property^="og:"]')].map((e) => [
                e.getAttribute("property"),
                e.content,
              ]),
            ),
            robots: doc.querySelector("meta[name=robots]")?.content ?? robots,
          };
        },
        { html, status: raw.status(), robots: raw.headers()["x-robots-tag"] ?? null },
      );
      assert.equal(meta.status, 200);
      for (const text of [
        meta.title,
        meta.heading,
        meta.description,
        meta.og["og:title"],
        meta.og["og:description"],
      ])
        assert.ok(text?.trim());
      assert.doesNotMatch(meta.robots ?? "", /\b(noindex|none)\b/i);
      console.log(JSON.stringify(meta));
    }
    const back = page.getByRole("link", { name: "К расписанию" });
    await back.focus();
    await back.press("Enter");
    const focused = async (id) => {
      await page.waitForFunction((id) => document.activeElement?.id === id, id);
    };
    await focused("catalog-results");
    const search = page.getByRole("searchbox");
    await search.fill("нетсовпадений0312");
    await search.press("Enter");
    await page.getByRole("status").filter({ hasText: "ничего не найдено" }).waitFor();
    await focused("catalog-results");
    const reset = page.getByRole("button", { name: "Сбросить фильтры" });
    await reset.press("Enter");
    await focused("catalog-query");
    assert.equal(await search.inputValue(), "");
    console.log("Фокус: возврат к выдаче, пустая выдача после поиска, поле после сброса.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
