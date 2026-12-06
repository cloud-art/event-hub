const assert = require("node:assert/strict");
const { writeFile } = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

const widths = [320, 390, 639, 640, 641, 703, 704, 705, 767, 768, 769, 1280];
const card = 'li:has(h4 a[href^="/events/print-studio"])';
const toggle = 'summary[aria-controls="catalog-extra-filters"]';
const filters = [
  toggle,
  "#catalog-filters",
  "#catalog-filters label",
  ...["q", "city", "theme", "from", "to", "seats"].map(
    (name) => `#catalog-filters [name="${name}"]`,
  ),
  "#catalog-filters button",
];
const covers = ["main .event-poster[data-theme]"];
const common = ["header", "header nav", "header a", "main", "main h1"];

async function snapshot(page, selectors) {
  return page.evaluate(async (selectors) => {
    await document.fonts.ready;
    return Object.fromEntries(
      selectors.map((selector) => {
        const nodes = [...document.querySelectorAll(selector)];
        if (!nodes.length) throw Error(`Не найден элемент: ${selector}`);
        return [
          selector,
          nodes.map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            const result = {
              rect: [x + scrollX, y + scrollY, width, height],
              display: s.display,
              font: [s.fontFamily, s.fontSize, s.fontWeight, s.lineHeight, s.letterSpacing],
              outline: [s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor],
              shadow: s.boxShadow,
            };
            if (el.hasAttribute("data-theme")) {
              // Не включаем адрес стенда и хеш сборки статического ресурса.
              result.cover = [
                el.dataset.theme,
                s.backgroundColor,
                s.backgroundImage.replace(/url\("([^"]+)"\)/g, (_, url) =>
                  new URL(url).pathname
                    .split("/")
                    .pop()
                    .replace(/\.[a-f0-9]+(?=\.svg$)/i, ""),
                ),
                s.backgroundSize,
                s.backgroundPosition,
                s.backgroundRepeat,
              ];
            }
            return result;
          }),
        ];
      }),
    );
  }, selectors);
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const rows = [];
  try {
    for (const lang of ["ru", "en"]) {
      const page = await browser.newPage({
        locale: lang,
        timezoneId: "UTC",
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
        ignoreHTTPSErrors: true,
      });
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        for (const path of ["/", "/events/print-studio"]) {
          const url = new URL(`${path}?lang=${lang}`, process.env.WEB_URL || "http://web:3000");
          assert.equal((await page.goto(url.href)).status(), 200, url.pathname);
          await page.getByRole("heading", { level: 1 }).waitFor();
          assert.equal(await page.locator("html").getAttribute("lang"), lang);
          const take = async (state, selectors) =>
            rows.push({ lang, width, path, state, elements: await snapshot(page, selectors) });
          if (path !== "/") {
            await take("detail", [
              ...common,
              "main > a",
              "main h1 + p",
              "main section[aria-label]",
              "main time",
              "#program",
              "#program h2",
              "#program ol",
              "#program ul",
            ]);
            continue;
          }
          await page.locator(`${card} h4 a`).waitFor();
          await take("catalog", [
            ...common,
            ...filters,
            "main ul:has(li h4)",
            card,
            `${card} h4`,
            ...covers,
          ]);
          await page.keyboard.press("Tab");
          if (await page.locator(toggle).isVisible()) {
            await page.locator(toggle).focus();
            await page.keyboard.press("Enter");
            await page.getByRole("searchbox").waitFor();
            await take("filters-open", filters);
          }
          for (const [state, selector, selectors] of [
            ["search-focus", '[name="q"]', filters],
            ["poster-focus", `${card} h4 a`, [card, `${card} h4 a`]],
          ]) {
            const target = page.locator(selector);
            await target.focus();
            assert.ok(await target.evaluate((el) => el.matches(":focus-visible")), state);
            await take(state, selectors);
          }
          // Отдельно снимаем запасную обложку независимо от тем в каталоге.
          await page.locator(`${card} [data-theme]`).evaluate((el) => {
            el.dataset.theme = "";
          });
          await take("fallback-cover", [`${card} [data-theme]`]);
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  const json = JSON.stringify(rows, null, 2) + "\n";
  if (process.env.SNAPSHOT_OUT) await writeFile(process.env.SNAPSHOT_OUT, json);
  else process.stdout.write(json);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
