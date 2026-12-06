const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

async function appearance(node, backgroundToken) {
  const style = await node.evaluate((el, token) => {
    const s = getComputedStyle(el);
    const color = el.ownerDocument.createElement("span");
    color.style.color = `var(${token})`;
    el.parentElement.append(color);
    const matches = s.backgroundColor === getComputedStyle(color).color;
    color.remove();
    return [matches, s.minHeight, s.borderTopWidth];
  }, backgroundToken);
  assert.deepEqual(style, [true, "44px", "1px"]);
}

async function focused(node) {
  assert.ok(
    await node.evaluate((el) => el === document.activeElement && el.matches(":focus-visible")),
  );
  assert.deepEqual(
    await node.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.outlineWidth, s.outlineStyle, s.outlineOffset];
    }),
    ["3px", "solid", "3px"],
  );
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    const base = process.env.WEB_URL || "http://site:3000";
    if (process.argv[2] === "consumer") {
      await page.goto(process.env.CONSUMER_URL || "http://consumer:3000");
      const input = page.getByLabel("Имя"),
        button = page.getByRole("button", { name: "Добавить" });
      await appearance(button, "--primary");
      await appearance(input, "--card");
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
      const select = page.getByRole("combobox", { name: "Формат" });
      for (const [mode, surface] of [
        ["light", "rgb(255, 255, 255)"],
        ["dark", "rgb(38, 43, 48)"],
      ]) {
        await page.locator("form").evaluate(
          (form, [name, bg]) => {
            form.dataset.eventhubTheme = name;
            form.style.setProperty("--popover", bg);
          },
          [mode, surface],
        );
        await select.press("Enter");
        const list = page.getByRole("listbox");
        await list.waitFor();
        assert.ok(
          await list.evaluate((el, bg) => {
            for (let parent = el; parent; parent = parent.parentElement) {
              if (getComputedStyle(parent).backgroundColor === bg) return true;
            }
            return false;
          }, surface),
        );
        if (mode === "light") await page.keyboard.press("Escape");
      }
      await page.getByRole("option", { name: "Онлайн" }).click();
      assert.deepEqual(
        await page.locator("form").evaluate((el) => new FormData(el).getAll("mode")),
        ["online"],
      );
      await select.press("Enter");
      await select.press("Escape");
      assert.ok(await select.evaluate((el) => el === document.activeElement));
      const city = page.getByRole("combobox", { name: /Город/ });
      await city.click();
      await page.getByRole("option", { name: "Москва" }).click();
      await button.click();
      await page.waitForFunction(
        () => document.querySelector("output")?.textContent === '["Test","Test"]',
      );
      await city.click();
      await page.getByRole("option", { name: "Москва", selected: true }).waitFor();
      assert.deepEqual(
        await page.locator("form").evaluate((el) => new FormData(el).getAll("city")),
        ["moscow"],
      );
    } else {
      await page.goto(base + "/login");
      const email = page.getByLabel("Email"),
        password = page.getByLabel("Пароль");
      await appearance(email, "--card");
      await appearance(page.getByRole("button", { name: "Войти" }), "--primary");
      await email.fill("test@example.invalid");
      await page.keyboard.press("Tab");
      await focused(password);
      await page.goto(base);
      const search = page.getByRole("searchbox"),
        submit = page.getByRole("button", { name: "Найти" });
      await appearance(search, "--card");
      await appearance(submit, "--primary");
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
