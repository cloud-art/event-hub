const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const events = require("../../../infra/source/events.json").filter((e) => e.published);
const base = process.env.WEB_URL || "http://web:3000";

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const page = await browser.newPage();
    if (process.argv[2] === "standalone") {
      await page.goto(base);
      const card = page.locator("main > div");
      assert.equal(await page.locator("main ul, main li, main form").count(), 0);
      const link = card.getByRole("link", { name: "Архив (Russian)", exact: true });
      await link.waitFor();
      assert.deepEqual(await card.locator("[lang=ru]").allTextContents(), [
        "Архив",
        "История",
        "Город",
        "Площадка",
      ]);
      assert.equal(await card.locator("[aria-hidden=true] b").innerText(), "Mar 27");
      assert.equal(await card.locator("time").innerText(), "27 March 2027 at 14:00");
      assert.match(await card.innerText(), /Moscow time/);
      assert.equal(
        await card.locator("a[href],button,input,select,textarea,[tabindex]").count(),
        1,
      );
      for (let i = 0; i < 30 && !(await link.evaluate((el) => el === document.activeElement)); i++)
        await page.keyboard.press("Tab");
      assert.ok(await link.evaluate((el) => el === document.activeElement));
      assert.equal(await card.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
      assert.ok(await link.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth) > 0));
      await page.keyboard.press("Tab");
      assert.ok(await card.evaluate((el) => !el.contains(document.activeElement)));
      await page.keyboard.press("Shift+Tab");
      assert.ok(await link.evaluate((el) => el === document.activeElement));
      const target = new URL("/events/city-archive?lang=en", base).href;
      await page.keyboard.press("Enter");
      await page.waitForURL(target);
      await page.goto(base);
      await card.click({ position: { x: 2, y: 2 } });
      await page.waitForURL(target);
      return;
    }
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const query of ["", "?lang=ru", "?lang=en"]) {
        await page.goto(base + "/" + query);
        const lang = query.endsWith("en") ? "en" : "ru";
        const rows = page.locator(".catalog li");
        assert.equal(await rows.count(), events.length);
        for (const [i, event] of events.entries()) {
          const row = rows.nth(i),
            link = row.getByRole("link");
          assert.equal(await link.getAttribute("href"), `/events/${event.id}${query}`);
          const date = new Date(event.startsAt);
          const timeZone = event.format === "online" ? "Europe/Moscow" : event.timezone;
          assert.equal(
            await row.locator("xpath=ancestor::section[1]").locator("h2 time").innerText(),
            new Intl.DateTimeFormat(lang, {
              day: "numeric",
              month: "long",
              timeZone,
            }).format(date),
          );
          assert.equal(
            (await row.locator("time").innerText()).replace(/\s+/g, " "),
            new Intl.DateTimeFormat(lang, {
              hourCycle: "h23",
              hour: "2-digit",
              minute: "2-digit",
              timeZoneName: "shortOffset",
              timeZone,
            })
              .format(date)
              .replace("GMT", "UTC"),
          );
          if (lang === "en") {
            assert.deepEqual(await row.locator("bdi[lang=ru]").allTextContents(), [
              event.title,
              event.venue,
            ]);
            assert.equal(
              await row
                .locator("xpath=ancestor::ul/preceding-sibling::h3[1]")
                .locator("bdi[lang=ru]")
                .innerText(),
              event.city,
            );
          }
          await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
          assert.ok(
            await row.evaluate((el) => {
              const r = el.getBoundingClientRect(),
                a = el.querySelector("a");
              const hit = (x, y) => document.elementFromPoint(x, y)?.closest("a") === a;
              return (
                [
                  [r.left + 1, r.top + 1],
                  [r.right - 1, r.bottom - 1],
                ].every(([x, y]) => hit(x, y)) &&
                !hit(r.right + 1, r.top + 1) &&
                !hit(r.left - 1, r.bottom - 1)
              );
            }),
            `Границы ${event.id}, ${width}px`,
          );
        }
      }
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
