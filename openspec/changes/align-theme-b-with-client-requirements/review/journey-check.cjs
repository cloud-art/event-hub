const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = pathToFileURL(path.join(__dirname, 'journey.html')).href;
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM});
  try {
    for (const width of [390,1280]) {
      const p = await browser.newPage({viewport:{width,height:width === 390 ? 844 : 900},reducedMotion:'reduce'});
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      p.setDefaultTimeout(4000);
      const l = s => p.locator(s);
      await p.goto(root);
      await l('[name=q]').fill('первого оттиска');
      await l('#filters button').click();
      await p.getByText('Встреч: 2',{exact:true}).waitFor();
      assert.equal(await l('#matches a').count(),2);
      await l('#matches a').last().click();
      await l('#open').click(); await l('#next-view').click();
      await l('#identity [type=email]').fill('guest@example.test'); await l('[type=password]').fill('test-password'); await l('#identity button').click();
      await l('#actions a').click();
      await l('#open').click(); await l('#self').uncheck(); await l('#add').click();
      await l('#people input').first().fill('Коллега'); await l('[type=email]').fill('peer@example.test');
      await l('#submit').click(); await l('#next-view').click();
      await p.getByText('Перейти к оплате',{exact:true}).click(); await l('#actions a').click();
      await p.reload();
      assert.equal(await l('#heading').innerText(),'Проверяем оплату');
      assert.equal(await l('#actions a').count(),1);
      await l('#actions a').click(); await p.getByText('Проверяем оплату. Подтверждения участия пока нет.').waitFor();
      const route = async (view, actions) => {
        await p.goto(root+'?view='+view);
        for (const [label, expected] of actions) {
          await p.getByRole('link',{name:label,exact:true}).last().click();
          await p.waitForURL(u=>u.searchParams.get('view') === expected);
          assert.equal(new URL(p.url()).searchParams.get('view'),expected);
        }
      };
      await route('owner',[['Отменить место коллеги','cancelOther'],['Оставить место','owner']]);
      await route('invited',[['Открыть трансляцию','stream']]);
      await route('participant',[['Отменить моё участие','cancel'],['Отменить моё участие','cancelled']]);
      await route('combined',[['Мои мероприятия организатора','staff']]);
      await route('admin',[['Отмена участия','cancelOther']]);
      await route('recover',[]);
      await l('#identity input').fill('guest@example.test'); await l('#identity button').click();
      await l('#heading').filter({hasText:'Восстановление пароля'}).waitFor();
      await l('summary').click(); await l('#response').selectOption('resetForm');
      await l('[type=password]').fill('new-test-password'); await l('#identity button').click();
      await p.getByRole('heading',{name:'Доступ восстановлен'}).waitFor();
      await route('limited',[]);
      await l('#identity input').fill('guest@example.test'); await l('#identity button').click();
      assert.equal(await l('#identity input').inputValue(),'guest@example.test');
      await route('waiting',[]); await l('summary').click(); await l('#response').selectOption('refunding');
      await p.getByRole('heading',{name:'Возврат в процессе'}).waitFor();
      await l('summary').click(); await l('#response').selectOption('refunded');
      await p.getByRole('heading',{name:'Деньги возвращены'}).waitFor();
      await route('staff',[]);
      await p.getByRole('link',{name:'Список участников'}).click();
      assert.equal(new URL(p.url()).pathname.split('/').pop(),'roster.html');
      await l('#roster:visible').waitFor();
      await p.goto(root);
      const cases = await l('#example option').evaluateAll(options=>options.map(o=>o.value));
      for (const view of cases) {
        await p.goto(root+'?view='+view);
        assert(await p.locator('h1:visible').count() === 1);
        assert(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),view);
        if (['denied','unavailable'].includes(view)) {
          assert.equal(await l('table:visible,a[download],#actions a,aside:visible').count(),0);
        }
      }
      await p.goto(root+'?q=первого+оттиска&city=Казань');
      await l('#matches a').first().click(); await p.getByRole('heading',{name:'Студия печатной графики',exact:true}).waitFor();
      await p.getByRole('link',{name:'‹ К расписанию'}).click(); await p.getByText('Встреч: 2',{exact:true}).waitFor();
      assert.equal(await l('[name=q]').inputValue(),'первого оттиска');
      assert.equal(await l('[name=city]').inputValue(),'Казань');
      await l('[name=city]').selectOption('Онлайн'); await l('#filters button').click();
      await p.getByText('Встречи не найдены',{exact:true}).waitFor();
      assert.equal(await l('#count').innerText(),'Встречи не найдены');
      await p.getByText('Сбросить фильтры').click(); await p.getByText('Встреч: 4',{exact:true}).waitFor();
      assert.equal(await l('#matches a').count(),4);
      assert.deepEqual(errors,[]);
      console.log(width, cases.length, 'вариантов; маршруты пройдены');
      await p.close();
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
