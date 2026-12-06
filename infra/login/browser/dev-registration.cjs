const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');

(async () => {
    const web = process.env.ACCOUNT_WEB_ORIGIN || 'http://localhost:3181';
    const account = JSON.parse(readFileSync('/run/account.json'));
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    try {
        const page = await browser.newPage();
        const id = process.env.DEV_FREE_ID || readFileSync('/run/dev-meetings','utf8').trim().split(' ')[0];
        assert.match(id, /^dev-open-meeting(?:-\d+)?$/);
        const card = `${web}/events/${id}`;
        await page.goto(card);
        await page.locator('header').getByRole('link', {name:'Войти'}).click();
        await page.getByLabel('Email').fill(account.email);
        await page.getByLabel('Пароль').fill(account.password);
        await page.getByRole('button', {name:'Войти'}).click();
        await page.waitForURL(card);
        const email = `dev-check-${randomUUID()}@example.invalid`;
        await page.getByRole('button', {name:'Записаться', exact:true}).click();
        await page.getByLabel('Имя', {exact:true}).fill('Проверка записи');
        await page.getByLabel('Email').fill(email);
        await page.getByRole('button', {name:'Подтвердить запись'}).click();
        await page.getByText('Запись подтверждена. Участников: 1').waitFor();
        if (process.env.CHECK_STAFF === '1') {
            await page.getByRole('banner').getByRole('link', {name:'Участники',exact:true}).waitFor();
        }
        await page.locator('header').getByText('Мои мероприятия').click();
        await page.locator(`main a[href="/me/events/${id}"]`).click();
        const row = page.getByRole('listitem').filter({hasText:email});
        await row.getByRole('button', {name:'Отменить запись'}).click();
        await page.getByRole('dialog').getByRole('button', {name:'Подтвердить отмену'}).click();
        await page.getByText('Запись отменена.', {exact:true}).waitFor();
        assert.equal(new URL(page.url()).pathname, `/me/events/${id}`);
        console.log('Запись подтверждена, видна в кабинете и отменена.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
