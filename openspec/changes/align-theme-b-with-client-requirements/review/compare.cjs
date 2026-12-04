// Сопоставление вычисленных стилей без записи в исходные файлы B.
const {chromium} = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const url = file => pathToFileURL(path.resolve(__dirname,file)).href;
async function style(p, selector, keys) {
  return p.locator(selector).first().evaluate((node, names) => names.map(name => getComputedStyle(node)[name]),keys);
}
(async()=>{
  const b = await chromium.launch({executablePath:process.env.CHROMIUM});
  try {
    for (const width of [390,1280]) {
      const p = await b.newPage({viewport:{width,height:width === 390 ? 844 : 900},reducedMotion:'reduce'});
      const ref = '../../../../prototypes/themes/b/';
      const values = [];
      for (const file of [ref+'event-edition.html','card.html']) {
        await p.goto(url(file));
        values.push(await Promise.all([
          style(p,'.event-facts h1',['fontFamily','fontSize','fontWeight','lineHeight']),
          style(p,'.event-facts',['padding']),
          style(p,'.reading',['columnGap','paddingTop']),
          style(p,'#participation',['padding','borderRadius','maxHeight','backgroundColor'])
        ]));
      }
      assert.deepEqual(values[0],values[1]);
      const controls = [];
      for (const file of [ref+'catalog-edition.html','journey.html']) {
        await p.goto(url(file));
        // Одинаковая проба четырёх вариантов нужна и на экранах, где не все представлены.
        const probe = await p.evaluateHandle(()=>{
          const box = document.createElement('div'); box.id = 'probe';
          for (const variant of ['default','ghost','accent','outlined']) {
            const button = document.createElement('button'); button.className = 'btn '+variant;
            button.textContent = 'Применить'; box.append(button);
          }
          document.body.prepend(box); return box;
        });
        const result = [];
        for (const kind of ['default','ghost','accent','outlined']) {
          const selector = '#probe .'+kind, button = p.locator(selector);
          const keys = ['color','backgroundColor','borderColor','minHeight','borderRadius','outlineStyle','outlineColor'];
          await p.mouse.move(width-1,200);
          result.push(await style(p,selector,keys));
          await button.hover(); result.push(await style(p,selector,keys));
          await p.mouse.down(); result.push(await style(p,selector,keys)); await p.mouse.up();
          await p.keyboard.press('Tab'); await p.keyboard.press('Shift+Tab');
          assert(await button.evaluate(x=>x.matches(':focus-visible')));
          result.push(await style(p,selector,keys));
          await button.evaluate(x=>x.disabled=true); result.push(await style(p,selector,keys));
        }
        controls.push(result); await probe.dispose();
      }
      assert.deepEqual(controls[0],controls[1]);
      await p.goto(url(ref+'catalog-edition.html'));
      const banner = p.locator('.poster-banner').nth(2);
      console.log(width,'баннер B:',await banner.evaluate(x=>[x.offsetWidth,x.offsetHeight]),'типографика, отступы, модалка и четыре варианта кнопок совпадают');
      await p.close();
    }
  } finally { await b.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
