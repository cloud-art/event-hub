const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    for(const width of [390,1280]){
      const p=await browser.newPage({viewport:{width,height:844}});
      p.setDefaultTimeout(4000);
      await p.clock.install({time:new Date('2027-03-15T12:00:00Z')});
      const file=name=>pathToFileURL(path.join(__dirname,name)).href;
      await p.goto(file('account-edition.html'));
      await p.getByText('Запись оформил: peer@example.test',{exact:true}).waitFor();
      await p.evaluate(()=>{
        paidRecord.save({state:'confirmed',members:[{name:'Вы',email:'guest@example.test'},{name:'Коллега',email:'peer@example.test'},{name:'Другой участник',email:'third@example.test'}]});
        sessionStorage.setItem('eh-prototype-list','yes');
      });
      async function login(email){
        const identity=p.locator('header .header-identity');
        if(await identity.textContent()==='Войти')await identity.click();
        else{
          const before=p.url();
          await identity.locator('summary').click();assert.equal(p.url(),before);
          await identity.getByText('Коллега',{exact:true}).waitFor();
          await identity.getByRole('button',{name:'Выйти'}).click();
          await p.getByRole('link',{name:'Войти',exact:true}).click();
        }
        await p.getByLabel('Email',{exact:true}).fill(email);
        await p.getByRole('button',{name:'Войти'}).click();
        await p.waitForURL('**/account-edition.html');
      }
      await login('PEER@example.test');
      await p.getByText('Коллега · peer@example.test').waitFor();
      await p.getByText('Вас пригласили',{exact:true}).waitFor();
      await p.getByText('Запись оформил: guest@example.test',{exact:true}).waitFor();
      assert.equal(await p.locator('article').count(),1);
      await p.goto(file('paid-edition.html'));await p.waitForURL('**/account-edition.html');
      await p.getByRole('button',{name:'Отменить запись'}).click();
      await p.getByText(/Вы отменяете только своё участие.*Плательщику вернутся 125/).waitFor();
      await p.getByRole('button',{name:'Подтвердить отмену'}).click();
      await p.getByText('Посмотреть в истории').click();
      await p.locator('article').getByText('Запись отменена').waitFor();
      await p.getByText('Запись оформил: guest@example.test',{exact:true}).waitFor();
      assert.equal(await p.locator('article').count(),1);
      assert.ok(!(await p.locator('article').innerText()).includes('Возврат'));
      await login('guest@example.test');
      await p.locator('.header-identity summary').click();
      await p.locator('.identity-panel').getByText('Демоучастник',{exact:true}).waitFor();
      await p.keyboard.press('Escape');
      await p.getByText('Другой участник · third@example.test').waitFor();
      assert.equal(await p.locator('article').count(),4);
      assert.equal(await p.locator('.invite-origin').count(),1);
      await p.locator('#cancel-invite').click();
      await p.getByRole('button',{name:'Подтвердить отмену'}).click();
      await p.getByText('История',{exact:true}).click();
      await p.clock.fastForward(9000);await p.getByText(/Возвращено 125/).waitFor();
      await p.reload();await p.getByText('Запись оформил: peer@example.test',{exact:true}).waitFor();
      console.log(`${width}: OK`);await p.close();
    }
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
