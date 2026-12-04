// Запуск с локальными Playwright и Chromium, по одному экрану за раз.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    for (const width of [390, 1280]) {
      for (const name of ['dispatch', 'journal', 'atlas', 'city-schedule']) {
        const page = await browser.newPage({ viewport: { width, height: 850 } });
        const errors = [];
        page.setDefaultTimeout(4000);
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(pathToFileURL(join(__dirname, 'directions.html')).href);
        await page.locator(`a[href="${name}.html"]`).first().click();
        await page.waitForURL(`**/${name}.html`, { waitUntil: 'load' });
        const fits = async () => assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${name}, ${width}: горизонтальная прокрутка`
        );
        await fits();
        if (name === 'city-schedule') {
          const days = page.locator('.day:visible');
          assert.equal(await days.count(), 2);
          assert.equal(await days.first().locator('.group').count(), 2);
          assert.equal(await days.first().locator('[data-city="Казань"] .slot').count(), 2);
          await page.locator('#city').selectOption({ label: 'Екатеринбург' });
          assert.equal(await days.count(), 2);
          assert.equal(await days.locator('h3:visible').count(), 0);
          await page.locator('#city').selectOption({ label: 'Все города' });
          assert.equal(await days.locator('h3:visible').count(), 3);
        }
        await page.locator('#city').selectOption({ label: 'Казань' });
        if (name === 'city-schedule') assert.equal(await page.locator('.day:visible').count(), 1);
        assert.equal(await page.locator('[data-city="Екатеринбург"]:visible').count(), 0);
        for (const step of ['studio', 'register', 'pending', 'confirm', 'account']) {
          await page.locator(`[data-step="${step}"]:visible`).first().click();
          await fits();
        }
        await page.getByText('Студия печатной графики', { exact: true }).filter({visible:true}).first().waitFor();
        await page.getByText(/запись подтверждена/i).filter({visible:true}).first().waitFor();
        assert.deepEqual(errors, []);
        await page.close();
        console.log(`${name}, ${width}: путь пройден`);
      }
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
