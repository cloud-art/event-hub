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
        const rollback = first.locator('form:has([name=capacity])').filter({hasText:'Черновик без цены'});
        const invalid = await rollback.evaluate(el=>Object.fromEntries(new FormData(el)));
        const rejected = await first.request.post(url,{form:{...invalid,capacity:'12',published:'Y'}});
        assert.equal(rejected.status(),422);
        assert.match(await rejected.text(),/цену/);
        await first.reload();
        assert.equal(await rollback.locator('[name=capacity]').inputValue(),'3');
        assert.equal(await rollback.locator('[name=published]').inputValue(),'N');
        const own = first.locator('form:has([name=capacity])').filter({hasNotText:'Черновик без цены'});
        const form = await own.evaluate(el=>Object.fromEntries(new FormData(el)));
        assert.equal((await first.request.post(url,{form:{...form,capacity:'-1'}})).status(),400);
        assert.equal((await first.request.post(url,{form:{...form,NAME:'Новое название'}})).status(),400);
        assert.equal(await own.locator('[name=capacity]').inputValue(),'');
        await own.locator('[name=capacity]').fill('8');
        await own.locator('[name=published]').selectOption('Y');
        const saved = first.waitForResponse(r=>r.url()===url && r.request().method()==='POST');
        await own.getByRole('button',{name:'Сохранить',exact:true}).click();
        assert.ok([302,303].includes((await saved).status()));
        await first.reload();
        assert.equal(await own.locator('[name=capacity]').inputValue(),'8');
        assert.equal(await own.locator('[name=published]').inputValue(),'Y');
        console.log('Готово к смене назначения.');
        await once(process.stdin,'data');
        const denied = first.waitForResponse(r=>r.url()===url && r.request().method()==='POST');
        await own.getByRole('button',{name:'Сохранить',exact:true}).click();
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
