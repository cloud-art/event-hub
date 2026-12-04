const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const root=pathToFileURL(path.join(__dirname,'journey.html'));
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280]){
      const p=await browser.newPage({viewport:{width,height:900}});
      p.setDefaultTimeout(4000);
      const errors=[];p.on('pageerror',e=>errors.push(e.message));
      for(const lang of ['ru','en'])for(const role of ['staff','admin']){
        await p.goto(new URL(`?lang=${lang}&role=${role}`,root).href);
        await p.locator('header nav a').nth(1).click();
        await p.locator('#actions a').first().click();
        await p.waitForURL(u=>u.pathname.endsWith('/roster.html'));
        await p.locator('#roster:visible').waitFor();
        const l=s=>p.locator(s);
        assert.equal(await l('html').getAttribute('lang'),lang);
        assert.equal(await l('#meeting option').count(),role==='staff'?4:6);
        assert.equal(await l('#cancelled').isChecked(),false);
        assert.equal(await l('tbody tr').count(),100);
        assert.match(await l('#result').innerText(),/130/);
        if(lang==='en')assert.doesNotMatch(await l('main').innerText(),/[А-Яа-я]/);
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        const csv=async()=>{
          await l('#export').click();
          await p.getByRole('button',{name:lang==='en'?'Download CSV':'Скачать CSV'}).waitFor();
          const downloaded=p.waitForEvent('download');await l('#export').click();
          const file=await fs.readFile(await (await downloaded).path());
          assert.equal(file.subarray(0,3).toString('hex'),'efbbbf');
          return file.toString('utf8').slice(1).split('\r\n');
        };
        const active=await csv();assert.equal(active.length,131);
        assert.equal(active[0],lang==='en'?'"Name";"E-mail";"Status";"Registration date"':'"Имя";"E-mail";"Статус";"Дата записи"');
        assert.match(active.at(-1),/person136@example.test.*"15\.03"$/);
        assert(!active.some(r=>r.includes('person120@')));
        await l('#query').fill('person120@');assert.equal(await l('#export').isDisabled(),true);
        await l('#cancelled').check();const cancelled=await csv();
        assert.equal(cancelled.length,2);assert.match(cancelled[1],/person120@example.test/);
        if(role==='admin'){
          await l('#meeting').selectOption('large');await l('#cancelled').check();
          const all=await csv();assert.equal(all.length,15001);assert.match(all.at(-1),/person15000@example.test/);
        }
        await l('summary').click();
        for(const access of ['denied','unavailable']){
          await l('#access').selectOption(access);await p.reload();
          assert.equal(await l('tbody tr').count(),0);
          assert.equal(await l('#roster').isVisible(),false);
          assert.equal(await l('a[download]').count(),0);
          await l('summary').click();
        }
      }
      assert.deepEqual(errors,[]);await p.close();console.log(width,'RU/EN: роли, CSV, поиск и отзыв проверены');
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
