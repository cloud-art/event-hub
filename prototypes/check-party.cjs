const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const card=pathToFileURL(path.join(__dirname,'event-edition.html')).href+'?catalog=2#print-studio-repeat';
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280]){
      const p=await browser.newPage({viewport:{width,height:844}});
      p.setDefaultTimeout(4000);
      const click=t=>p.getByRole('button',{name:t,exact:true}).click();
      await p.clock.install({time:new Date('2027-03-19T10:00:00Z')});
      await p.goto(card);await click('Записаться');await click('Добавить коллегу');
      await p.getByLabel('Имя',{exact:true}).fill('Коллега');await p.getByLabel('Email',{exact:true}).fill('peer@example.test');
      await click('Забронировать');await p.getByText('Коллега · peer@example.test').waitFor();
      await click('Перейти к оплате');await p.getByText('Коллега · peer@example.test').waitFor();
      await p.clock.fastForward(901000);await click('Забронировать снова');
      assert.equal(await p.getByLabel('Email',{exact:true}).inputValue(),'peer@example.test');
      await p.getByText('Итого: 2 × 125 ₽ = 250 ₽').waitFor();await click('Забронировать');
      await click('Отменить бронь группы');await click('Оставить бронь');
      await click('Отменить бронь группы');await click('Отменить бронь');
      await p.getByRole('heading',{name:'Бронь отменена'}).waitFor();
      await click('Забронировать снова');await p.getByRole('dialog').waitFor();
      await p.clock.setFixedTime(new Date('2027-03-20T13:45:00+03:00'));
      await click('Забронировать');await p.getByText('Новая бронь недоступна.',{exact:true}).waitFor();
      await p.goto(card);await p.getByText('Бронирование закрыто за 15 минут до начала.').waitFor();
      await p.close();console.log(`${width}: OK`);
    }
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
