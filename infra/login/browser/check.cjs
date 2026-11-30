const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
(async () => {
    const creds = JSON.parse(readFileSync('/run/account.json'));
    const browser = await chromium.launch({executablePath: '/usr/bin/chromium'});
    try {
        const page = await browser.newPage();
        const card = 'https://web.eventhub.test/events/print-studio?lang=ru#program';
        await page.goto(card);
        const personal = () => page.evaluate(async () =>
            (await fetch('https://api.eventhub.test/api/v1/me/events', {credentials: 'include'})).status);
        assert.equal(await personal(), 401);
        await page.waitForFunction(() => document.querySelector('a[href*="returnTo"]')?.href.includes('%23program'));
        await page.getByRole('link', {name:'Войти', exact:true}).click();
        await page.getByLabel('Email').fill(creds.email);
        await page.getByLabel('Пароль').fill(creds.password);
        await page.getByRole('button', {name:'Войти', exact:true}).click();
        await page.waitForURL(card);
        assert.equal(await personal(), 200);
        console.log('Вход через форму и возврат на карточку: личный API вернул 401 до входа и 200 после.');
    } finally { await browser.close(); }
})().catch(() => { console.error('Проверка входа в Chromium не прошла.'); process.exitCode = 1; });
