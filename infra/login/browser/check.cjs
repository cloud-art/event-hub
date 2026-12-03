const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
async function check(browser, kind) {
    const creds = JSON.parse(readFileSync(`/run/${kind}.json`));
    const context = await browser.newContext();
    try {
        const page = await context.newPage();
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
        const sample = process.env.REVIEW_ONLINE === '1';
        const result = await page.evaluate(async sample => {
            const read = path => fetch('https://api.eventhub.test/api/v1/organizer/events'+path,{credentials:'include'});
            const list = await read('');
            const ids = list.ok ? (await list.json()).events.map(row => row.id).sort() : [];
            const statuses = [];
            for (const id of ['print-studio','city-archive','draft-session',...(sample ? ['review-online'] : [])]) {
                statuses.push((await read(`/${id}/participants`)).status);
            }
            return {status:list.status,ids,statuses};
        }, sample);
        const expected = {
            account: {status:403,ids:[],statuses:[403,403,403]},
            organizer: {status:200,ids:['print-studio'],statuses:[200,403,403]},
            admin: {status:200,ids:['city-archive','draft-session','print-studio'],statuses:[200,200,200]},
        };
        if (sample) {
            for (const role of ['organizer','admin']) expected[role].ids.push('review-online');
            for (const role of Object.keys(expected)) expected[role].statuses.push(role === 'account' ? 403 : 200);
        }
        assert.deepEqual(result, expected[kind]);
        console.log(`${kind}: вход через форму, возврат на карточку и область доступа проверены.`);
    } finally { await context.close(); }
}
(async () => {
    const browser = await chromium.launch({executablePath: '/usr/bin/chromium'});
    try {
        for (const kind of ['account','organizer','admin']) await check(browser,kind);
    } finally { await browser.close(); }
})().catch(() => { console.error('Проверка входа в Chromium не прошла.'); process.exitCode = 1; });
