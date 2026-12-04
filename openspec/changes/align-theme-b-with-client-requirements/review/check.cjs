// Проверка локальных примеров, без обращения к приложению и двойникам.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    for (const width of [390, 1280]) {
      const p = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: 'reduce' });
      p.setDefaultTimeout(3000);
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      const l = s => p.locator(s);
      await p.goto(pathToFileURL(path.join(__dirname, 'card.html')).href);
      await l('summary').click();
      const choose = (id, index) => l(id).selectOption({ index });
      for (let state = 0; state < 9; state++) {
        await choose('#state', state);
        assert.equal(await l('#event').isVisible(), state < 6);
        if (state < 6) assert.equal(await l('#open').isEnabled(), [0, 4].includes(state));
      }
      await choose('#state', 4);
      await choose('#access', 1);
      await l('#open').click();
      assert.equal(await l('#party').isVisible(), false);
      await p.keyboard.press('Escape');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'open');
      await choose('#access', 0);
      await choose('#answer', 1);
      await l('#open').click();
      await l('#self').uncheck();
      for (let i = 0; i < 10; i++) {
        await l('#add').click();
        const row = l('#people fieldset').last();
        await row.locator('input').first().fill(`Коллега ${i + 1}`);
        await row.locator('[type=email]').fill(`person${i}@example.test`);
        assert.equal(await row.locator('select').inputValue(), 'Онлайн');
      }
      assert.equal(await l('#add').isDisabled(), true);
      await l('#submit').click();
      assert.match(await l('#result').innerText(), /не хватает мест/);
      assert.equal(await l('#people fieldset').count(), 10);
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth));
      await p.keyboard.press('Escape');
      await choose('#state', 0);
      for (const session of [0, 1]) {
        await choose('#session', session);
        for (const answer of [0, 3]) {
          await choose('#answer', answer);
          await l('#open').click();
          await l('#submit').click();
          assert.equal(await l('#party').isVisible(), false);
          assert.match(await l('#result').innerText(), answer ? /неизвестен/ : session ? /подтверждена/ : /15 минут/);
          await p.keyboard.press('Escape');
          await l('#open').click();
          assert.equal(await l('#submit').isVisible(), false);
          await p.keyboard.press('Escape');
        }
      }
      await p.reload();
      await l('#open').click();
      assert.equal(await l('#submit').isVisible(), false);
      assert.match(await l('#result').innerText(),/неизвестен/);
      assert.deepEqual(errors, []);
      await p.close();
      console.log(`${width}: пройдено`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
