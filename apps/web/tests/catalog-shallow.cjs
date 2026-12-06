const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: ["--disable-features=OverlayScrollbar"],
  });
  try {
    const root = process.env.WEB_URL || "http://web:3000";
    const native = await browser.newPage({ javaScriptEnabled: false });
    await native.goto(`${root}/?lang=en`);
    const nativeForm = native.getByRole("search");
    await nativeForm.getByLabel("City", { exact: true }).selectOption("online");
    assert.deepEqual(await nativeForm.evaluate((el) => new FormData(el).getAll("city")), [
      "online",
    ]);
    await nativeForm.getByRole("button", { name: "Search", exact: true }).click();
    assert.deepEqual(new URL(native.url()).searchParams.getAll("city"), ["online"]);
    assert.equal(await nativeForm.getByLabel("City", { exact: true }).inputValue(), "online");
    await native.close();
    for (const width of [390, 1280]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 1280 ? 940 : 800 },
      });
      await page.goto(root);
      const form = page.getByRole("search");
      const search = form.getByRole("searchbox");
      const apply = form.getByRole("button", { name: "Найти", exact: true });
      const reset = form.getByRole("button", { name: "Сбросить фильтры" });
      await form.locator("#catalog-extra-filters button").waitFor({ state: "attached" });
      assert.ok((await reset.isVisible()) && (await reset.isDisabled()));
      const results = page.locator("#catalog-results");
      const previousCards = await results.innerHTML();
      const city = form.getByRole("combobox", { name: "Город", exact: true });
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(
        "**/api/catalog?*",
        async (route) => {
          await gate;
          await route.continue();
        },
        { times: 1 },
      );
      try {
        await city.press("Enter");
        await page.getByRole("listbox").waitFor();
        await page.keyboard.press("Escape");
        await page.getByRole("listbox").waitFor({ state: "hidden" });
        await city.and(page.locator(":focus")).waitFor({ timeout: 5000 });
        assert.ok(await city.evaluate((el) => el === document.activeElement));
        await city.press("Enter");
        await page.getByRole("option", { name: "Онлайн", exact: true }).click();
        assert.deepEqual(await form.evaluate((el) => new FormData(el).getAll("city")), ["online"]);
        await apply.click();
        await page.locator('#catalog-results[aria-busy="true"]').waitFor();
        assert.equal(await results.innerHTML(), previousCards);
      } finally {
        release();
      }
      await page.locator('#catalog-results[aria-busy="false"]').waitFor();
      await reset.click();
      await page.waitForURL(new URL("/", root).href);
      await search.fill("черновик");
      await reset.click();
      assert.equal(await search.inputValue(), "");
      assert.equal(new URL(page.url()).search, "");
      assert.ok(await reset.isDisabled());
      await apply.scrollIntoViewIfNeeded();
      const documentBox = (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x: x + window.scrollX, y: y + window.scrollY, width, height };
      };
      const position = await apply.evaluate(documentBox);
      const { x: left } = await form.evaluate(documentBox);
      let navigations = 0;
      page.on("request", (r) => {
        if (r.isNavigationRequest()) navigations++;
      });
      await search.fill("нетсовпадений0312");
      await page.route("**/api/catalog?q=*", (route) => route.fulfill({ status: 503 }), {
        times: 1,
      });
      await apply.click();
      await results.getByRole("alert").waitFor();
      assert.deepEqual(await apply.evaluate(documentBox), position);
      const failedUrl = page.url();
      const retryRequest = page.waitForRequest(
        (req) => req.method() === "GET" && new URL(req.url()).pathname === "/api/catalog",
      );
      await apply.click();
      assert.equal(new URL((await retryRequest).url()).search, new URL(failedUrl).search);
      await page.getByText("По заданным условиям ничего не найдено.").waitFor();
      const url = new URL(page.url());
      assert.deepEqual([...url.searchParams], [["q", "нетсовпадений0312"]]);
      assert.equal(url.hash, "");
      assert.deepEqual(await apply.evaluate(documentBox), position);
      assert.equal((await form.evaluate(documentBox)).x, left);
      assert.ok(await reset.isEnabled());
      await reset.click();
      await page.waitForURL(new URL("/", root).href);
      await page.locator(".catalog a").first().waitFor();
      assert.equal((await form.evaluate(documentBox)).x, left);
      assert.equal(await search.inputValue(), "");
      await page.goBack();
      await page.getByText("По заданным условиям ничего не найдено.").waitFor();
      assert.equal(await search.inputValue(), "нетсовпадений0312");
      assert.equal(navigations, 0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
