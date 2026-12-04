// Повторное открытие ссылок и изменение условий уже на открытой странице.
const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {join}=require('node:path');
const root=pathToFileURL(join(__dirname,'journey.html'));
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280])for(const lang of ['ru','en']){
      const p=await browser.newPage({viewport:{width,height:width===390?844:900},reducedMotion:'reduce'});
      const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(4000);
      const go=(file,query='')=>p.goto(new URL(`${file}?lang=${lang}&${query}`,root).href);
      const l=s=>p.locator(s);
      await p.clock.install({time:new Date('2027-03-19T13:50:00+03:00')});
      await go('journey.html','city=Казань');
      assert.equal(await l('#matches h3').count(),0);
      await p.screenshot({path:`/tmp/eh-third-${lang}-${width}.png`});
      await go('card.html');await l('summary').click();await l('#state').selectOption({index:2});
      await l('#retry').click();await l('#retry:visible').waitFor();
      assert(await l('#open').isDisabled());assert(await l('#retry').evaluate(n=>n===document.activeElement));
      await go('journey.html','view=login&returnTo=account');
      await l('[type=email]').fill('owner@example.test');await l('[type=password]').fill('test');
      await l('#identity button').click();await l('#actions a').click();
      await go('card.html','guest=1&session=print-studio-repeat');
      await l('#open').click();await l('#self-name').fill('Alex');await l('#submit').click();
      const original=p.url();await l('#next-view').click();const held=p.url();
      await l('summary').click();await l('#response').selectOption('expired');
      await l('#actions a').click();assert.equal(new URL(p.url()).searchParams.has('group'),false);
      await l('#open').click();assert(await l('#party').isVisible());
      await p.evaluate(()=>sessionStorage.setItem('review-login-until','0'));
      await l('#self-name').fill('Alex');await l('#submit').click();assert(await l('#party').isHidden());
      await p.goto(original);await l('#open').click();assert(await l('#party').isHidden());
      await p.goto(held);await l('[type=email]').fill('owner@example.test');await l('[type=password]').fill('test');
      await l('#identity button').click();await l('#actions a').click();
      await l('#heading').filter({hasText:/истёк|expired/i}).waitFor().catch(e=>{throw Error(`${p.url()} ${errors}: ${e.message}`);});
      await go('card.html','guest=1&session=print-studio-repeat');await l('#open').click();
      await l('#self-name').fill('Alex');await l('#submit').click();await l('#next-view').click();
      await l('#actions a').first().click();await l('#actions a').click();
      await l('summary').click();await l('#response').selectOption('paymentOK');await l('#actions a').click();
      await l('#actions a').first().click();
      const participant=p.url();
      await p.clock.pauseAt(new Date('2027-03-19T13:59:59+03:00'));
      await l('#actions a').last().click();await l('#message').filter({hasText:/полн|original payment/i}).waitFor();
      await p.clock.fastForward(2000);await l('#actions a').last().click();
      await l('#message').filter({hasText:/не вернутся|no refund/i}).waitFor();
      await p.clock.fastForward((86400-1800)*1000);
      // Здесь отдельно проверяем срок отмены при действующем входе.
      await p.evaluate(()=>sessionStorage.setItem('review-login-until',Date.now()+86400000));
      await l('#actions a').last().click();await l('#heading').filter({hasText:/недоступна|unavailable/i}).waitFor();
      assert.equal(await l('#actions a').count(),0);
      const boundary=new URL(participant);boundary.searchParams.set('seconds','1800');
      await p.goto(boundary.href);await l('#actions a').last().click();await l('#actions a').last().click();await p.goto(participant);
      await l('#heading').filter({hasText:/История|History/}).waitFor();
      assert.equal(await l('#actions a[href*="stream"]').count(),0);
      await go('roster.html','role=admin&access=unavailable');
      assert(await l('#roster').isHidden());assert.match(await l('#notice').innerText(),lang==='en'?/access/i:/права/);
      assert.deepEqual(errors,[]);await p.close();console.log(lang,width,'повторные переходы пройдены');
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
