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
      const city = form.locator("select[name=city]");
      const firstCity = await city.locator("option").last().getAttribute("value");
      assert.ok(firstCity);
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
        await city.selectOption(firstCity);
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
      const position = await apply.boundingBox();
      const left = await form.evaluate((el) => el.getBoundingClientRect().left);
      let navigations = 0;
      page.on("request", (r) => {
        if (r.isNavigationRequest()) navigations++;
      });
      await search.fill("нетсовпадений0312");
      await apply.click();
      await page.getByText("По заданным условиям ничего не найдено.").waitFor();
      const url = new URL(page.url());
      assert.deepEqual([...url.searchParams], [["q", "нетсовпадений0312"]]);
      assert.equal(url.hash, "");
      assert.deepEqual(await apply.boundingBox(), position);
      assert.equal(await form.evaluate((el) => el.getBoundingClientRect().left), left);
      assert.ok(await reset.isEnabled());
      await reset.click();
      await page.waitForURL(new URL("/", root).href);
      await page.locator(".catalog a").first().waitFor();
      assert.equal(await form.evaluate((el) => el.getBoundingClientRect().left), left);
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
