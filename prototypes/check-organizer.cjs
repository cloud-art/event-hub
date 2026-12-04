const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280]){
      const p=await b.newPage({viewport:{width,height:844}});
      p.setDefaultTimeout(4000);
      const file=name=>pathToFileURL(path.join(__dirname,name)).href;
      const click=t=>p.getByRole('button',{name:t,exact:true}).click();
      await p.clock.install({time:new Date('2027-03-15T10:00:00Z')});
      await p.goto(file('event-edition.html')+'?catalog=2#print-studio-repeat');
      await click('Записаться');await click('Добавить коллегу');
      await p.getByLabel('Имя',{exact:true}).fill('Коллега');await p.getByLabel('Email',{exact:true}).fill('peer@example.test');
      await click('Забронировать');await click('Перейти к оплате');await click('Оплатить 250 ₽');
      await p.clock.fastForward(9000);await p.getByText('Моя запись',{exact:true}).click();
      await p.locator('article').filter({hasText:'Коллега · peer@example.test'}).getByRole('button').click();await click('Подтвердить отмену');
      await p.goto(file('organizer-edition.html'));assert.ok(await p.locator('#roster').isHidden());
      await p.getByText('Войти как организатор').click();await click('Войти');
      await p.getByText('Занято мест: 1').waitFor();
      assert.equal(await p.locator('tbody tr').count(),1);
      await p.getByLabel('Включить отменённые').check();assert.equal(await p.locator('tbody tr').count(),2);
      await p.getByLabel('Поиск участников').fill('PEER');assert.equal(await p.locator('tbody tr').count(),1);
      await click('Подготовить CSV');await p.clock.fastForward(500);
      const download=p.waitForEvent('download');await click('Скачать CSV');
      const data=await fs.readFile(await (await download).path(),'utf8');
      assert.equal(data.charCodeAt(0),0xfeff);assert.equal(data.split('\r\n').length,2);
      assert.ok(data.includes('\"Коллега\";\"peer@example.test\";\"Запись отменена\";\"15.03\"'));
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(width===390)assert.ok(await p.locator('.scroll').evaluate(n=>n.scrollWidth===n.clientWidth));
      await p.getByLabel('Мероприятие',{exact:true}).selectOption('sample');
      await p.getByText('Показано 100 из 130').waitFor();
      await p.getByLabel('Включить отменённые').check();
      await p.getByText('Показано 100 из 136, из них отменённых: 6').waitFor();
      assert.equal(await p.locator('tbody tr').count(),100);
      await click('Подготовить CSV');await p.clock.fastForward(500);
      const full=p.waitForEvent('download');await click('Скачать CSV');
      assert.equal((await fs.readFile(await (await full).path(),'utf8')).split('\r\n').length,137);
      await click('Показать ещё');assert.equal(await p.locator('tbody tr').count(),136);
      assert.ok(await p.locator('#more').isHidden());
      await p.getByLabel('Поиск участников').fill('PERSON136@');await p.getByText(/Показано 1 из 1,/).waitFor();
      await p.getByLabel('Поиск участников').fill('');await p.getByText(/Показано 100 из 136,/).waitFor();
      await p.getByLabel('Мероприятие',{exact:true}).selectOption('print-studio');await p.getByText('Участников нет.').waitFor();
      await p.locator('.header-identity summary').click();await click('Выйти');await p.goto(file('organizer-edition.html'));
      assert.ok(await p.locator('#roster').isHidden());
      await p.close();console.log(`${width}: OK`);
    }
  }finally{await b.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
