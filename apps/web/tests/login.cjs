const assert = require('node:assert/strict');
const { chromium } = require('/opt/node_modules/playwright-core');

(async () => {
    const base = process.env.WEB_URL;
    const endpoint = process.env.ACCOUNT_API_ORIGIN + '/api/v1/sessions/browser';
    const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--disable-dev-shm-usage'] });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        const card = base + '/events/print-studio?lang=ru&from=catalog#program';
        await page.goto(card);
        const link = page.locator('main').getByRole('link', { name: 'Войти', exact: true });
        await page.waitForFunction(() => document.querySelector('a[href*="returnTo"]')?.href.includes('%23program'));
        await link.click();
        let result = 401;
        let calls = 0;
        await page.route(endpoint, route => {
            assert.equal(route.request().method(), 'POST');
            assert.deepEqual(route.request().postDataJSON(), { email: 'test@example.invalid', password: 'тест' });
            calls++;
            return route.fulfill({ status: result, headers: {
                'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true',
            } });
        });
        const submit = async () => {
            await page.getByLabel('Email').fill('test@example.invalid');
            await page.getByLabel('Пароль').fill('тест');
            await page.getByRole('button', { name: 'Войти', exact: true }).click();
        };
        await submit();
        await page.getByRole('alert').filter({ hasText: 'Проверьте email' }).waitFor();
        result = 204;
        await submit();
        await page.waitForURL(card);
        for (const external of ['https://external.invalid/', '//external.invalid/events/1']) {
            await page.goto(base + '/login?returnTo=' + encodeURIComponent(external));
            assert.equal(await page.getByRole('link', { name: 'Назад' }).getAttribute('href'), '/');
            await submit();
            await page.waitForURL(base + '/');
        }
        assert.equal(calls, 4);
        console.log('Карточка, ошибка входа, возврат с параметрами и фрагментом, отклонение внешних адресов проверены.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
