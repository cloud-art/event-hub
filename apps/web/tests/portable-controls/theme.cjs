const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");
const path = require("node:path");

async function colors(node, property = "color", outside = false) {
  return node.evaluate(
    (el, { property, outside }) => {
      let surface = outside ? el.parentElement : el;
      while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)")
        surface = surface.parentElement;
      if (!surface) throw Error("Нет непрозрачной подложки");
      const style = getComputedStyle(el);
      if (
        property === "outlineColor" &&
        (style.outlineStyle === "none" || !parseFloat(style.outlineWidth))
      )
        throw Error("Рамка фокуса не видна");
      if (
        property === "borderTopColor" &&
        (style.borderTopStyle === "none" || !parseFloat(style.borderTopWidth))
      )
        throw Error("Граница поля не видна");
      return [style[property], getComputedStyle(surface).backgroundColor];
    },
    { property, outside },
  );
}

function luminance(color) {
  assert.match(color, /^rgb\(\d+, \d+, \d+\)$/);
  return color
    .match(/\d+/g)
    .map(Number)
    .map((n) => n / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    // Проверяем CSS и нативный фокус, без гонки с гидратацией при смене палитры.
    const page = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width: 900, height: 1100 },
    });
    const site = await browser.newPage();
    const base = process.env.WEB_URL || "http://site:3000";
    await site.goto(base + "/login");
    await site.getByLabel("Email").waitFor();
    await site.waitForFunction(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim(),
    );
    const reference = {
      input: await colors(site.getByLabel("Email")),
      button: await colors(site.getByRole("button", { name: "Войти" })),
    };
    const report = {};
    for (const palette of ["light", "dark"]) {
      await page.goto((process.env.CONSUMER_URL || "http://consumer:3000") + "/theme");
      const sample = page.locator(".theme-sample"),
        input = sample.getByRole("textbox"),
        button = sample.getByRole("button", { name: "Добавить" }),
        cards = sample.locator(":scope > div");
      await sample.evaluate((el, p) => (el.dataset.eventhubTheme = p), palette);
      await page.mouse.move(890, 0);
      const shot = (state) =>
        sample.screenshot({
          path: path.join(process.env.SHOTS || "/tmp", `${palette}-${state}.png`),
        });
      const rows = (report[palette] = {});
      async function measure(name, node, property, outside = false, min = 4.5) {
        const pair = await colors(node, property, outside);
        const [hi, lo] = pair.map(luminance).sort((a, b) => b - a);
        const ratio = (hi + 0.05) / (lo + 0.05);
        assert.ok(ratio >= min, `${palette}/${name}: ${ratio} < ${min}`);
        if (palette === "light" && reference[name]) assert.deepEqual(pair, reference[name], name);
        if (palette === "dark") assert.notDeepEqual(pair, report.light[name].pair, name);
        rows[name] = { pair, ratio: +ratio.toFixed(2) };
      }
      await measure("input", input);
      await measure("button", button);
      await measure("border", input, "borderTopColor", true, 3);
      await shot("normal");
      await page.keyboard.press("Tab");
      assert.ok(await input.evaluate((e) => e.matches(":focus-visible")));
      await measure("inputFocus", input, "outlineColor", true, 3);
      await input.evaluate((e) => e.setAttribute("aria-invalid", "true"));
      await measure("error", input, "borderTopColor", true, 3);
      assert.notEqual(rows.error.pair[0], rows.border.pair[0]);
      await shot("error-focus");
      await page.keyboard.press("Tab");
      assert.ok(await button.evaluate((e) => e.matches(":focus-visible")));
      await measure("buttonFocus", button, "outlineColor", true, 3);
      await shot("button-focus");
      await button.hover();
      await measure("hover", button);
      assert.notEqual(rows.hover.pair[1], rows.button.pair[1]);
      await shot("hover");
      await page.mouse.move(890, 0);
      for (let i = 0; i < 2; i++) {
        const card = cards.nth(i),
          link = card.locator("h2 a");
        const image = await card
          .locator("[aria-hidden]")
          .evaluate((el) => getComputedStyle(el).backgroundImage);
        if (i === 0) {
          assert.match(image, /url\(.*plan.*\.svg/);
          await page.evaluate(async (css) => {
            const img = new Image();
            img.src = css.match(/url\("(.*?)"\)/)[1];
            await img.decode();
          }, image);
        } else assert.match(image, /repeating-linear-gradient/);
        await measure(`title${i}`, link);
        await measure(`date${i}`, card.locator("b"));
        await measure(`metadata${i}`, card.locator("p"));
        await page.keyboard.press("Tab");
        assert.ok(await link.evaluate((e) => e.matches(":focus-visible")));
        assert.equal(await card.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
        await measure(`cardFocus${i}`, link, "outlineColor", true, 3);
        await shot(`card-${i}-focus`);
      }
      for (const [variant, name] of [
        ["outline", "С рамкой"],
        ["ghost", "Без рамки"],
      ]) {
        const control = sample.getByRole("button", { name, exact: true });
        await control.hover();
        const before = await control.boundingBox();
        const hover = await colors(control);
        await page.mouse.down();
        try {
          await measure(variant, control);
          assert.notEqual(rows[variant].pair[1], hover[1], `${palette}/${variant}: фон нажатия`);
          assert.deepEqual(await control.boundingBox(), before, `${palette}/${variant}: смещение`);
        } finally {
          await page.mouse.up();
        }
      }
    }
    console.log(JSON.stringify(report));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
