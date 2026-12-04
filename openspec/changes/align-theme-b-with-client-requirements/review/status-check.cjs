const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {join}=require('node:path');
const root=pathToFileURL(join(__dirname,'journey.html'));
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280])for(const lang of ['ru','en']){
      const p=await browser.newPage({viewport:{width,height:900}});
      p.setDefaultTimeout(4000);
      const l=s=>p.locator(s);
      for(const session of ['print-studio','print-studio-repeat']){
        await p.goto(new URL(`?view=login&lang=${lang}`,root).href);
        await l('[type=email]').fill('owner@example.test');await l('[type=password]').fill('test');
        await l('#identity button').click();await l('#actions a').waitFor();
        await p.goto(new URL(`card.html?guest=1&format=hall&session=${session}&lang=${lang}`,root).href);
        await l('#open').click();await l('#self-name').fill('Alex');
        await l('#submit').click();
        await p.reload();assert(await l('#open').isEnabled(),'Статус существующей записи должен открываться без свободных мест');
        await l('#open').click();assert(await l('#party').isHidden());await l('#next-view').click();
        const id=new URL(p.url()).searchParams.get('group');
        if(session==='print-studio'){
          await l('#actions a[href*="view=participant"]').click();await l('#actions a[href*="view=cancel"]').click();
        }else await l('#actions a[href*="view=withdraw"]').click();
        const expected=session==='print-studio'?'cancel':'withdraw';
        await p.waitForURL(u=>u.searchParams.get('view')===expected);
        await p.evaluate(()=>sessionStorage.setItem('review-login-until','0'));
        await l('#actions a').last().click();
        assert.equal(await p.evaluate(id=>JSON.parse(sessionStorage.getItem(`review-group-${id}`))[0].cancelled,id),undefined);
        assert.equal(await p.evaluate(id=>sessionStorage.getItem(`review-state-${id}`),id),session==='print-studio'?'confirmed':'held');
        await l('#identity [type=email]:visible').waitFor();
        await l('[type=email]').fill('owner@example.test');await l('[type=password]').fill('test');
        await l('#identity button').click();await p.waitForURL(u=>u.searchParams.get('view')==='verified');
        assert.equal(await l('#actions a').innerText(),lang==='en'?'Continue':'Продолжить');
        await l('#actions a').click();await p.waitForURL(u=>u.searchParams.get('view')===expected);
        assert.equal(new URL(p.url()).searchParams.get('group'),id);
        await l('#actions a').nth(1).waitFor();
        assert.equal(await p.evaluate(id=>JSON.parse(sessionStorage.getItem(`review-group-${id}`))[0].cancelled,id),undefined);
      }
      await p.goto(new URL(`card.html?guest=1&session=print-studio&lang=${lang}`,root).href);
      await l('#open').click();await l('#self').uncheck();
      for(const name of ['Sam','Pat']){
        await l('#add').click();const row=l('#people fieldset').last();
        await row.locator('input').first().fill(name);await row.locator('[type=email]').fill(`${name}@example.test`);
      }
      await l('#submit').click();await l('#next-view').click();
      await l('#detail li').filter({hasText:'Pat@example.test'}).locator('a').click();
      await p.waitForURL(u=>u.searchParams.get('view')==='cancelOther');
      const cancellation=p.url();
      await p.evaluate(()=>sessionStorage.setItem('review-login-until','0'));
      await l('#actions a[href*="view=cancelled"]').click();await l('#identity [type=email]:visible').waitFor();
      await l('[type=email]').fill('owner@example.test');
      await l('[type=password]').fill('test');await l('#identity button').click();await l('#actions a').click();
      assert.equal(p.url(),cancellation);
      assert.match(await l('#detail li').innerText(),/Pat@example.test/);
      await l('#actions a').last().click();await p.waitForURL(u=>u.searchParams.get('view')==='cancelled');
      assert.deepEqual(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('review-group-'+new URL(location.href).searchParams.get('group'))).map(m=>!!m.cancelled)),[false,true]);
      await p.close();console.log(width,lang,'статус и отмена после истечения входа пройдены');
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
