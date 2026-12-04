// Проверка условий макета, без обращения к приложению или интеграциям.
const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const root=pathToFileURL(path.join(__dirname,'journey.html'));
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280]){
      const p=await browser.newPage({viewport:{width,height:900},timezoneId:'Asia/Yekaterinburg'});
      const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3500);
      const l=s=>p.locator(s);
      const goto=query=>p.goto(new URL(query,root).href);
      await goto('?lang=en&dates=zones&day=2027-03-21&until=2027-03-21');
      assert.equal(await l('#matches a').count(),2);
      await l('[name=city]').selectOption(['Владивосток','Онлайн']);await l('#filters button').click();
      const shared=p.url();await l('#matches a').last().click();
      assert.deepEqual(errors,[]);
      await l('#when').filter({hasText:'00:30, Moscow'}).waitFor().catch(e=>{throw Error(`${p.url()}: ${errors.join('; ')} ${e.message}`);});
      await p.getByRole('link',{name:'Back to schedule'}).click();
      await l('#matches a').nth(1).waitFor();
      assert.equal(await l('[name=city] option:checked').count(),2);
      const clean=await browser.newPage();await clean.goto(shared);assert.equal(await clean.locator('#matches a').count(),2);
      await clean.clock.setFixedTime(new Date('2027-03-21T00:31:00+03:00'));await clean.goto(shared);
      assert.equal(await clean.locator('#matches a').count(),0);
      assert.equal(await clean.locator('[name=city] option:checked').count(),2);await clean.close();
      await goto('?lang=en&q=first+sketch');assert.equal(await l('#matches a').count(),2);
      await l('#matches a').last().click();await l('#open').click();await l('#next-view').click();
      await l('[type=email]').fill('booker@example.test');await l('[type=password]').fill('test-password');
      await l('#identity button').click();await l('#actions a').click();await l('#open').click();
      await l('#self').uncheck();await l('#add').click();await l('#people input').first().fill('Alex');
      await l('#people [type=email]').fill('alex@example.test');await l('#submit').click();await l('#next-view').click();
      await l('#message').filter({hasText:'RUB 125'}).waitFor();
      const held=p.url();
      await p.getByRole('link',{name:'Continue to payment'}).click();await l('#actions a').click();
      await goto(held);assert.equal(await l('#actions a').filter({hasText:'Continue to payment'}).count(),0);
      await l('header nav a').nth(1).click();await l('#message').filter({hasText:'Checking payment'}).waitFor();
      await l('summary').click();await l('#response').selectOption('paymentOK');await l('#actions a').click();
      await l('#heading').filter({hasText:'My group'}).waitFor();
      assert.equal(await l('a').filter({hasText:'Open stream'}).count(),0);
      await p.getByRole('link',{name:'Cancel a colleague’s place'}).click();
      assert.match(await l('#detail li').innerText(),/alex@example.test/);
      for(const [seconds,pattern] of [[86400,/original payment method/],[86399,/no refund/i],[1800,/no refund/i],[1799,/less than 30/i]]){
        const url=new URL(p.url());url.searchParams.set('seconds',seconds);await p.goto(url.href);
        assert.match(await l('#message').innerText(),pattern);
        assert.equal(await l('#actions a').count(),seconds<1800?0:2);
      }
      const target=new URL(p.url());target.searchParams.set('seconds','86400');
      await p.goto(target.href);await l('#actions a').last().click();
      await l('#message').filter({hasText:'Refund for this place in progress'}).waitFor();
      await l('summary').click();await l('#response').selectOption('placeRefunded');
      await l('#message').filter({hasText:'cost of one place'}).waitFor();
      for(const role of ['invited','staff','admin','combined']){
        await goto(`?lang=en&role=${role}`);await l('header nav a').nth(1).click();
        assert.equal(new URL(p.url()).searchParams.get('view'),role);
        assert.doesNotMatch(await l('#heading').innerText(),/[А-Яа-я]/);
      }
      await goto('card.html?lang=en');await l('summary').click();
      await l('#existing').fill('9');await l('#existing').press('Tab');await l('#open').click();
      await l('#add').click();await l('#people input').first().fill('Alex');await l('#people [type=email]').fill('alex@example.test');
      await l('#submit').click();assert.match(await l('#result').innerText(),/exceed 10/);
      await l('#people button').click();await l('#submit').click();assert.match(await l('#result').innerText(),/15 minutes/);
      await p.keyboard.press('Escape');
      for(const [session,seconds,allowed] of [[0,901,true],[0,900,false],[1,1,true],[1,0,false]]){
        await l('#session').selectOption({index:session});await l('#seconds').fill(String(seconds));await l('#seconds').press('Tab');
        assert.equal(await l('#open').isEnabled(),allowed);
      }
      await goto('card.html?lang=en&session=print-studio&guest=1');
      await l('summary').click();await l('#answer').selectOption({index:4});
      await l('#open').click();await l('#self').uncheck();await l('#add').click();
      await l('#people input').first().fill('Pat');await l('#people [type=email]').fill('Pat@example.test');
      await l('#submit').click();assert.match(await l('#result').innerText(),/busy/);
      assert.equal(await l('#people [type=email]').inputValue(),'Pat@example.test');
      await l('#submit').click();await l('#next-view').click();await l('#detail li').filter({hasText:'Pat@example.test'}).waitFor();
      await goto('card.html?lang=en&session=print-studio&guest=1');
      assert.match(await l('#status').innerText(),/Hall full/);
      await l('#open').click();await l('#self').uncheck();await l('#add').click();
      await l('#people input').first().fill('Pat');await l('#people [type=email]').fill('pat@EXAMPLE.test');
      await l('#submit').click();assert.match(await l('#result').innerText(),/already registered/);
      await goto('card.html?lang=en&dates=zones&format=online');assert.match(await l('#when').innerText(),/Moscow/);
      await l('#open').click();assert.equal(await l('#self-mode select').inputValue(),'Online');
      await p.keyboard.press('Escape');await l('summary').click();await l('#format').selectOption('hall');
      await l('#state').selectOption({index:4});assert.equal(await l('#open').isDisabled(),true);
      await goto('?view=login&lang=en&returnTo=account');
      await l('[type=email]').fill('pat@EXAMPLE.test');await l('[type=password]').fill('test-password');
      await l('#identity button').click();await l('#actions a').click();
      await l('#heading').filter({hasText:'My invitation'}).waitFor();
      assert.equal(await l('#actions a').filter({hasText:'Open stream'}).count(),0);
      await p.getByRole('link',{name:'Cancel my place'}).click();
      assert.match(await l('#detail li').innerText(),/Pat@example.test/);
      await l('#actions a').last().click();await l('#heading').filter({hasText:'Place cancelled'}).waitFor();
      await l('header nav a').nth(1).click();await l('#heading').filter({hasText:'History'}).waitFor();
      assert.equal(await l('#detail li').count(),1);
      await goto('?view=login&lang=en&returnTo=account');
      await l('[type=email]').fill('stranger@example.test');await l('[type=password]').fill('test-password');
      await l('#identity button').click();await l('#actions a').click();
      await l('#message').filter({hasText:'No registrations'}).waitFor();
      await goto('card.html?lang=en&guest=1&session=print-studio');
      await l('#open').click();await l('#submit').click();
      assert.equal(await l('#self-name').evaluate(n=>n.validity.valueMissing),true);
      await l('#self-name').fill('Alex Booker');await l('#submit').click();await l('#next-view').click();
      assert.match(await l('#detail li').innerText(),/Alex Booker.*stranger@example.test/);
      await goto('?lang=en&view=staff');await l('#actions a').click();
      await l('#meeting').selectOption('print-studio');await l('tbody tr').filter({hasText:'Alex Booker'}).waitFor();
      await goto('card.html?lang=en');await l('summary').click();await l('#example-opening').fill('2027-03-19T13:00');
      await l('#example-opening').press('Tab');assert.equal(await l('#open').isDisabled(),true);
      await p.clock.install({time:new Date('2027-03-20T13:44:55+03:00')});
      await goto('card.html?lang=en');await l('#open').click();
      await p.clock.fastForward(5000);await l('#submit').click();
      assert.match(await l('#result').innerText(),/Registration closed/);
      assert.equal(await l('#next-view').isVisible(),false);
      await goto('?lang=en&view=unpublished');await p.getByRole('link',{name:'Event details'}).click();
      await l('#private-account:visible').waitFor();
      assert.equal(await l('#open').isDisabled(),true);await l('#private-account').click();
      await p.getByRole('link',{name:'Continue to payment'}).waitFor();
      await goto('?lang=en&view=unpublished');await l('summary').click();await l('#response').selectOption('participant');
      await p.getByRole('link',{name:'Event details'}).click();await l('#private-account').click();
      await p.getByRole('link',{name:'Cancel my place'}).waitFor();
      await goto('card.html?lang=en&publication=off');assert.equal(await l('#event').isVisible(),false);
      await goto('?view=catalog&lang=en');
      for(const v of await l('#example option').evaluateAll(o=>o.map(x=>x.value))){
        await goto(`?view=${v}&lang=en`);
        const copy=await l('main').innerText();
        if(v!=='fallback') assert.doesNotMatch(copy,/[А-Яа-я]{2}/,v);
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),v);
      }
      assert.deepEqual(errors,[]);await p.close();console.log(width,'EN, часовые пояса, роли, состав, границы и ссылки: пройдено');
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
