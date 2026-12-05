const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  try {
    const base = process.env.WEB_URL;
    for (const lang of ["ru", "en"]) {
      const url = new URL(`/?lang=${lang}&sort=start`, base);
      let expected;
      for (const pass of [1, 2]) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
        const page = await context.newPage();
        const session = await context.newCDPSession(page);
        await session.send("Network.enable");
        await session.send("Network.emulateNetworkConditions", {
          offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750,
        });
        assert.equal((await page.goto(url.href)).status(), 200);
        const links = page.locator('main a[href^="/events/"]');
        await links.first().waitFor();
        if (pass === 1) {
          const name = new URL(await links.first().getAttribute("href"), base);
          const detail = await context.request.get(name.href);
          assert.equal(detail.status(), 200);
          const apiUrl = new URL("/api/v1/events", process.env.API_BASE_URL);
          apiUrl.searchParams.set("lang", lang);
          const list = await context.request.get(apiUrl.href);
          assert.equal(list.status(), 200);
          const city = (await list.json()).map(item => item.filterValues?.city ?? item.city).find(Boolean);
          assert.ok(city);
          url.searchParams.set("city", city);
          assert.equal((await page.goto(url.href)).status(), 200);
          await links.first().waitFor();
        }
        assert.equal(page.url(), url.href);
        const cards = await links.evaluateAll(nodes => [...new Set(nodes.map(n => n.getAttribute("href")))]);
        assert.ok(cards.length);
        if (expected) assert.deepEqual(cards, expected);
        expected = cards;
        const raw = await context.request.get(url.href, { headers: { "User-Agent": "TelegramBot (like TwitterBot)" } });
        assert.equal(raw.status(), 200);
        const metadata = await page.evaluate(html => {
          const doc = new DOMParser().parseFromString(html, "text/html");
          return [doc.documentElement.lang, doc.querySelector('meta[property="og:title"]')?.content,
            doc.querySelector('meta[property="og:description"]')?.content,
            [...new Set([...doc.querySelectorAll('main a[href^="/events/"]')].map(n => n.getAttribute("href")))]];
        }, await raw.text());
        assert.equal(metadata[0], lang);
        assert.match(metadata[1], lang === "ru" ? /Мероприятия/ : /Events/);
        assert.match(metadata[2], lang === "ru" ? /подборке/ : /selection/);
        assert.deepEqual(metadata[3], cards);
        const domMs = await page.evaluate(() => performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd);
        for (let i = 0; i < 80 && !await links.evaluateAll(nodes => nodes.includes(document.activeElement)); i++)
          await page.keyboard.press("Tab");
        const focused = await page.locator(":focus").getAttribute("href");
        assert.ok(cards.includes(focused));
        await page.keyboard.press("Enter");
        await page.waitForURL(new URL(focused, base).href);
        await page.locator("main h1").waitFor();
        console.log(JSON.stringify({ lang, pass, cards: cards.length, domMs: Math.round(domMs), ogTitle: metadata[1] }));
        await context.close();
      }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
