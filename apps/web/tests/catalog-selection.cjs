const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

// Сценарий для отдельного Битрикса: между двумя фазами снять print-studio с публикации.
(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const root = process.env.WEB_URL || "http://web:3000";
    const seedEvents =
      process.env.REVIEW_ONLINE === "1"
        ? ["review-online", "print-studio", "city-archive"]
        : ["print-studio", "city-archive"];
    const p = await browser.newPage({
      viewport: { width: 360, height: 800 },
      timezoneId: "Europe/Kaliningrad",
    });
    const q = p.locator("[name=q]");
    const ids = (page) =>
      page
        .locator('.catalog a[href^="/events/"]')
        .evaluateAll((links) => links.map((a) => new URL(a.href).pathname.split("/").pop()));
    const wait = async (page) => {
      await page.getByRole("heading", { level: 1 }).waitFor();
      if (page.viewportSize().width < 768) {
        const toggle = page.locator("button[aria-controls=catalog-extra-filters]");
        await toggle.waitFor();
        if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
      }
      await page.locator("form [name=q]").waitFor();
    };
    const submit = async () => {
      await Promise.all([
        p.waitForResponse((response) => new URL(response.url()).pathname === "/api/catalog"),
        p
          .locator("form")
          .getByRole("button", { name: /найти|применить|показать/i })
          .click(),
      ]);
      await wait(p);
      await p.locator("#catalog-results[aria-busy=false]").waitFor();
    };
    if (process.argv[2] === "unavailable") {
      await p.goto(root);
      await p
        .getByRole("alert")
        .filter({ hasText: /не удалось/i })
        .waitFor();
      assert.deepEqual(await ids(p), []);
      console.log("Недоступный API: сообщение об ошибке, не пустая подборка.");
      return;
    }
    if (process.argv[2] === "after") {
      const url = new URL(process.env.SELECTION_URL);
      assert.equal(url.origin, new URL(root).origin);
      await p.goto(url.href);
      await wait(p);
      assert.deepEqual(await ids(p), ["city-archive"]);
      assert.equal(await p.locator("[name=from]").inputValue(), "2026-01-01");
      console.log("После снятия публикации: та же ссылка, только city-archive.");
      return;
    }
    await p.goto(root);
    await wait(p);
    await q.fill("встреча");
    await p.locator("#catalog-dates button").click();
    await p.getByLabel("Дата с", { exact: true }).fill("2026-01-01");
    await p.keyboard.press("Escape");
    await submit();
    const url = p.url();
    assert.deepEqual(await ids(p), seedEvents);
    const second = await browser.newPage({ timezoneId: "Asia/Vladivostok" });
    await second.goto(url);
    await wait(second);
    const fields = (page) =>
      page
        .locator("form")
        .first()
        .evaluate((f) => [...new FormData(f).entries()]);
    assert.deepEqual(await fields(second), await fields(p));
    assert.deepEqual(await ids(second), await ids(p));
    const filtered = new URL(url);
    const printDate = process.env.PRINT_DATE || "2026-12-06";
    for (const [k, v] of Object.entries({
      q: "оттиска",
      city: "Казань",
      from: printDate,
      to: printDate,
      theme: "Печать",
      seats: "1",
      sort: "start",
    }))
      filtered.searchParams.set(k, v);
    await second.goto(filtered.href);
    await wait(second);
    assert.deepEqual(await ids(second), ["print-studio"]);
    assert.equal(await second.locator("[name=seats]").isChecked(), true);
    await q.fill("архив");
    await submit();
    assert.deepEqual(await ids(p), ["city-archive"]);
    await q.fill("нетсовпадений0312");
    await submit();
    assert.deepEqual(await ids(p), []);
    assert.equal(await p.getByRole("main").getByRole("alert").count(), 0);
    await p
      .getByRole("main")
      .getByRole("status")
      .filter({ hasText: "По заданным условиям ничего не найдено." })
      .waitFor();
    await p.goBack();
    await wait(p);
    assert.deepEqual(await ids(p), ["city-archive"]);
    const reset = p.getByRole("button", { name: /сбросить/i });
    await reset.click();
    await p.waitForURL(new URL("/", root).href);
    await wait(p);
    assert.equal(await q.inputValue(), "");
    assert.deepEqual(await ids(p), seedEvents);
    console.log(url);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
