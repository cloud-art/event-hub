const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const url = 'http://cms:8080/bitrix/admin/eventhub_organizer.php';
(async () => {
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium', args:['--disable-dev-shm-usage']});
    try {
        async function login(name) {
            const page = await browser.newPage();
            page.setDefaultTimeout(10000);
            await page.goto(url);
            await page.locator('[name=USER_LOGIN]:visible').fill('test-'+name);
            await page.locator('[name=USER_PASSWORD]:visible').fill(process.env.FORM_TEST_PASSWORD);
            await page.locator('[name=USER_PASSWORD]:visible').press('Enter');
            await page.waitForSelector('text=Мои мероприятия');
            return page;
        }
        const first = await login('first');
        const second = await login('second');
        assert.equal(await second.locator('[name=capacity]').count(),0);
        const form = await first.locator('form:has([name=capacity])').evaluate(el=>Object.fromEntries(new FormData(el)));
        assert.equal((await first.request.post(url,{form:{...form,capacity:'-1'}})).status(),400);
        assert.equal((await first.request.post(url,{form:{...form,NAME:'Новое название'}})).status(),400);
        await first.locator('[name=capacity]').fill('8');
        await first.locator('[name=published]').selectOption('N');
        await first.getByRole('button',{name:'Сохранить',exact:true}).click();
        await first.waitForSelector('[name=capacity]');
        assert.equal(await first.locator('[name=capacity]').inputValue(),'8');
        assert.equal(await first.locator('[name=published]').inputValue(),'N');
        console.log('Готово к смене назначения.');
        await once(process.stdin,'data');
        const denied = first.waitForResponse(r=>r.url()===url && r.request().method()==='POST');
        await first.getByRole('button',{name:'Сохранить',exact:true}).click();
        assert.equal((await denied).status(),403);
        await second.reload();
        assert.equal(await second.locator('[name=capacity]').inputValue(),'8');
        console.log('Готово к отзыву роли.');
        await once(process.stdin,'data');
        const revoked = second.waitForResponse(r=>r.url()===url && r.request().method()==='POST');
        await second.getByRole('button',{name:'Сохранить',exact:true}).click();
        assert.equal((await revoked).status(),403);
        console.log('Своя и чужая карточки, переназначение и отзыв роли проверены.');
    } finally { await browser.close(); process.stdin.pause(); }
})().catch(error=>{console.error(error); process.exitCode=1;});
