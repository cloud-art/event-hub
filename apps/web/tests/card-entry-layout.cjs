const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const root = process.env.WEB_URL;
  const { email, password } = JSON.parse(await readFile(process.env.ORGANIZER_FILE, "utf8"));
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${root}/login`);
    await page.locator("[name=email]").fill(email);
    await page.locator("[name=password]").fill(password);
    await page.locator("form button[type=submit]").click();
    await page.waitForURL((url) => url.pathname !== "/login");
    const html = await browser.newContext({
      javaScriptEnabled: false,
      storageState: await context.storageState(),
    });
    const server = await html.newPage();
    const firstReads = [];
    page.on("request", (req) => {
      if (
        /\/me\/navigation|\/registration-access|\/api\/v1\/me\/events\/dev-open-meeting/.test(
          req.url(),
        )
      )
        firstReads.push(new URL(req.url()).pathname);
    });
    for (const width of [320, 390, 768, 1280]) {
      for (const tab of [server, page]) await tab.setViewportSize({ width, height: 844 });
      const positions = [];
      for (const tab of [server, page]) {
        const response = await tab.goto(`${root}/events/dev-open-meeting`);
        assert.match(response.headers()["cache-control"], /no-store/);
        assert.ok((await tab.locator("header summary").textContent()) === email);
        const button = tab.getByRole("button", { name: "Записаться", exact: true });
        positions.push(
          await Promise.all([tab.locator("main h1 + p").boundingBox(), button.boundingBox()]),
        );
      }
      assert.deepEqual(positions[1], positions[0], `${width}px`);
    }
    await page.getByRole("button", { name: "Записаться", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    assert.deepEqual(firstReads, []);
    const headerBoxes = () =>
      page
        .locator(".site-brand, .site-header nav a, .site-session, .site-session summary")
        .evaluateAll((elements) =>
          elements.map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [x, y, width, height];
          }),
        );
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${root}/events/dev-open-meeting`);
      await page.locator(".site-session summary").waitFor();
      const expected = await headerBoxes();
      assert.equal(expected.length, 6);
      for (const path of ["/", "/me/events", "/organizer/events"]) {
        await page.locator(`.site-header nav a[href="${path}"]`).click();
        await page.waitForURL((url) => url.pathname === path);
        await page.locator(`.site-header nav a[href="${path}"][aria-current]`).waitFor();
        assert.deepEqual(await headerBoxes(), expected, `${width}px ${path}`);
      }
    }
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/organizer/events", async (route) => {
      await gate;
      await route.fulfill({ json: { events: [] } });
    });
    await server.goto(`${root}/me/events`);
    await server.getByRole("navigation", { name: "Разделы записей" }).waitFor();
    await server.goto(`${root}/organizer/events`);
    await page.reload({ waitUntil: "domcontentloaded" });
    const spinner = page.getByRole("status", { name: "Загружаем мероприятия" });
    try {
      await spinner.locator("svg").waitFor();
      assert.equal(await spinner.innerText(), "");
      for (const tab of [server, page]) {
        assert.ok(await tab.getByRole("combobox", { name: "Мероприятие" }).isDisabled());
        assert.ok(await tab.getByRole("searchbox", { name: "Поиск участников" }).isDisabled());
        assert.ok(await tab.getByRole("button", { name: "Подготовить CSV" }).isDisabled());
        await tab
          .getByRole("table")
          .getByRole("status", { name: "Загружаем участников" })
          .waitFor();
      }
    } finally {
      release();
    }
    await spinner.waitFor({ state: "detached" });
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
