const { chromium } = require('playwright-core');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');

(async () => {
    const creds = JSON.parse(readFileSync('/run/account.json'));
    const browser = await chromium.launch({executablePath: '/usr/bin/chromium'});
    try {
        const page = await browser.newPage();
        const card = 'https://web.eventhub.test/events/print-studio';
        await page.goto(card);
        await page.getByRole('region', {name:'Участие', exact:true})
            .getByRole('link', {name:'Войти', exact:true}).click();
        const form = page.getByRole('main').locator('form');
        await form.getByLabel('Email', {exact:true}).fill(creds.email);
        await form.getByLabel('Пароль', {exact:true}).fill(creds.password);
        await form.getByRole('button', {name:'Войти', exact:true}).click();
        await page.waitForURL(card);
        assert.equal(await page.evaluate(async () =>
            (await fetch('https://api.eventhub.test/api/v1/me/events', {credentials:'include'})).status), 200);
        console.log('Вход через промышленную сборку Next.js и чтение личного API подтверждены.');
    } finally { await browser.close(); }
})().catch(error => { console.error(String(error.message).split('\n')[0]); process.exitCode = 1; });
