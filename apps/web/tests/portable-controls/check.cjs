const assert = require("node:assert/strict");
const { chromium } = require("/opt/node_modules/playwright-core");

async function appearance(node, background) {
  const style = await node.evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.backgroundColor, s.borderRadius, s.minHeight, s.borderTopWidth];
  });
  assert.deepEqual(style, [background, "5px", "44px", "1px"]);
}

async function focused(node) {
  assert.ok(
    await node.evaluate((el) => el === document.activeElement && el.matches(":focus-visible")),
  );
  assert.deepEqual(
    await node.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.outlineColor, s.outlineWidth, s.outlineStyle, s.outlineOffset];
    }),
    ["rgb(9, 92, 153)", "3px", "solid", "3px"],
  );
}

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const page = await browser.newPage();
    const base = process.env.WEB_URL || "http://site:3000";
    if (process.argv[2] === "consumer") {
      await page.goto(process.env.CONSUMER_URL || "http://consumer:3000");
      const input = page.getByLabel("Имя"),
        button = page.getByRole("button", { name: "Добавить" });
      await appearance(button, "rgb(132, 43, 64)");
      await appearance(input, "rgb(255, 255, 255)");
      const [before, after] = await page.evaluate(() => {
        const sheets = [...document.styleSheets].filter((s) => !s.disabled);
        const take = () =>
          ["main", "h1", "ul"].map((sel) => {
            const s = getComputedStyle(document.querySelector(sel));
            return [s.margin, s.padding, s.maxWidth, s.font, s.listStyle, s.color];
          });
        sheets.forEach((s) => {
          s.disabled = true;
        });
        const before = take();
        sheets.forEach((s) => {
          s.disabled = false;
        });
        return [before, take()];
      });
      assert.deepEqual(after, before);
      await page.keyboard.press("Tab");
      await focused(input);
      await page.keyboard.type("Test");
      await page.keyboard.press("Tab");
      await focused(button);
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => document.querySelector("output")?.textContent === '["Test"]',
      );
      const disabled = page.getByRole("button", { name: "Недоступно" });
      assert.ok(await disabled.isDisabled());
      await page.keyboard.press("Tab");
      assert.ok(await disabled.evaluate((el) => el !== document.activeElement));
      await disabled.click({ force: true });
      assert.equal(await page.locator("output").innerText(), '["Test"]');
    } else {
      await page.goto(base + "/login");
      const email = page.getByLabel("Email"),
        password = page.getByLabel("Пароль");
      await appearance(email, "rgb(255, 255, 255)");
      await appearance(page.getByRole("button", { name: "Войти" }), "rgb(132, 43, 64)");
      await email.fill("test@example.invalid");
      await page.keyboard.press("Tab");
      await focused(password);
      await page.goto(base);
      const search = page.getByRole("searchbox"),
        submit = page.getByRole("button", { name: "Найти" });
      await appearance(search, "rgb(255, 255, 255)");
      await appearance(submit, "rgb(132, 43, 64)");
      await search.fill("архив");
      await submit.click();
      await page.waitForURL((url) => url.searchParams.get("q") === "архив");
      assert.equal(await search.inputValue(), "архив");
      await page.locator('.catalog a[href="/events/city-archive"]').waitFor();
    }
    console.log("Проверка пройдена:", process.argv[2]);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
