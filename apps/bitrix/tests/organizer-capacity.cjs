const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const {chromium} = require('/opt/node_modules/playwright-core');

(async () => {
    assert.equal(process.env.ORGANIZER_TEST, 'isolated');
    const url = `http://${process.env.FORM_HOST}:8080/bitrix/admin/eventhub_organizer.php`;
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium', args:['--disable-dev-shm-usage']});
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(url);
        await page.locator('[name=USER_LOGIN]:visible').fill(process.env.FORM_LOGIN);
        const password = page.locator('[name=USER_PASSWORD]:visible');
        await password.fill(process.env.FORM_PASSWORD);
        await password.press('Enter');
        for (const [name,capacity,published,status,after,active] of [
            ['онлайн','','Y',302,'','Y'],
            ['онлайн','0','Y',302,'0','Y'],
            ['онлайн',null,'Y',302,'0','Y'],
            ['очный','','Y',422,'7','Y'],
            ['гибридный','','Y',422,'7','Y'],
            ['гибридный','','N',302,'','N'],
            ['гибридный','','Y',422,'','N'],
            ['без цены','12','Y',422,'7','N'],
        ]) {
            // С отправкой, перенаправлением и повторным чтением не превышаем лимит активности CMS.
            await delay(3500);
            const form = page.locator('form').filter({has:page.getByRole('heading',{name,exact:true})});
            const input = form.locator('[name=capacity]');
            if (capacity === null) await input.evaluate(el=>el.disabled = true);
            else await input.fill(capacity);
            await form.locator('[name=published]').selectOption(published);
            const posted = page.waitForResponse(r=>r.url()===url && r.request().method()==='POST');
            await form.getByRole('button',{name:'Сохранить',exact:true}).click();
            const response = await posted;
            assert.ok(status === 302 ? [302,303].includes(response.status()) : response.status() === status,
                `${name}: ответ ${response.status()}`);
            if (status === 422) assert.match(await response.text(), name === 'без цены' ? /цену/ : /вместимость/);
            const reopened = await page.goto(url);
            assert.equal(reopened.status(),200,`${name}: повторное открытие, ${await page.title()}`);
            assert.equal(await form.count(),1,`${name}: формы после сохранения: ${await page.locator('form h3').allTextContents()}; ${await page.title()}`);
            assert.equal(await input.inputValue(),after,name);
            assert.equal(await form.locator('[name=published]').inputValue(),active,name);
        }
        console.log('Восемь отправок формы: очистка, ноль, отсутствие поля и откат проверены.');
    } finally { await browser.close(); }
})().catch(error=>{console.error(error); process.exitCode=1;});
