const assert = require('node:assert/strict');
const { chromium } = require('/opt/node_modules/playwright-core');

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 },
      isMobile: true, hasTouch: true, deviceScaleFactor: 1, locale: 'ru-RU' });
    const base = process.env.WEB_URL || 'http://web:3000';
    const selection = `${base}/?lang=ru&sort=start`;
    const response = await page.goto(selection);
    assert.equal(response.status(), 200);
    const card = page.locator('.catalog h4 a').first();
    await card.waitFor();
    const path = await card.getAttribute('href');
    const title = await card.innerText();
    for (const [view, target] of [['каталог', selection], ['карточка', new URL(path, base).href]]) {
      if (view === 'карточка') await page.waitForURL(target);
      const heading = page.getByRole('heading', { level: 1 });
      await heading.waitFor();
      if (view === 'каталог') await page.locator('[aria-controls=catalog-extra-filters]').click();
      const snapshot = await page.locator('main').ariaSnapshot();
      assert(snapshot.includes(view === 'каталог' ? 'searchbox' : title));
      const metrics = await page.evaluate(() => {
        const fg = getComputedStyle(document.querySelector('main h1')).color;
        const backdrop = el => {
          for (; el; el = el.parentElement) {
            const color = getComputedStyle(el).backgroundColor;
            if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') return color;
          }
          return 'rgb(255,255,255)';
        };
        const link = getComputedStyle(document.querySelector('main a')).color;
        const lum = rgb => rgb.match(/\d+/g).slice(0, 3).map(n => n / 255)
          .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
          .reduce((sum, x, i) => sum + x * [.2126, .7152, .0722][i], 0);
        const contrast = (color, el) => {
          const a = lum(color), b = lum(backdrop(el));
          return ((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2);
        };
        return { width: innerWidth, scroll: document.documentElement.scrollWidth,
          headingContrast: contrast(fg, document.querySelector('main h1')), linkContrast: contrast(link, document.querySelector('main a')),
          domMs: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd) };
      });
      assert.equal(metrics.width, 320);
      assert.equal(metrics.scroll, metrics.width);
      assert(Number(metrics.headingContrast) >= 3 && Number(metrics.linkContrast) >= 4.5);
      await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const large = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(large, metrics.width);
      if (view === 'каталог') {
        await page.locator('#catalog-dates summary').click();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), metrics.width);
        await page.keyboard.press('Escape');
      }
      console.log(JSON.stringify({ view, ...metrics, widthAtDoubleText: large }));
      if (view === 'каталог') {
        for (let i = 0; i < 40 && !await card.evaluate(e => e === document.activeElement); i++)
          await page.keyboard.press('Tab');
        assert(await card.evaluate(e => e === document.activeElement && getComputedStyle(e).outlineStyle !== 'none'));
        await page.keyboard.press('Enter');
      }
    }
    // Ответ сервера без исполнения скриптов, не результат внешнего обхода.
    for (const url of [selection, new URL(path, base).href]) {
      const raw = await page.request.get(url, { headers: { 'User-Agent': 'TelegramBot (like TwitterBot)' } });
      const html = await raw.text();
      console.log(JSON.stringify(await page.evaluate(({ html, status, robots }) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return { status, title: doc.title, heading: doc.querySelector('main h1')?.textContent,
          description: doc.querySelector('meta[name=description]')?.content ?? null,
          og: [...doc.querySelectorAll('meta[property^="og:"]')].map(e => e.getAttribute('property')),
          robots: doc.querySelector('meta[name=robots]')?.content ?? robots };
      }, { html, status: raw.status(), robots: raw.headers()['x-robots-tag'] ?? null })));
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
