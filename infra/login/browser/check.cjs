const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const web = process.env.ACCOUNT_WEB_ORIGIN || 'https://web.eventhub.test';
const api = process.env.ACCOUNT_API_ORIGIN || 'https://api.eventhub.test';
async function check(browser, kind) {
    const creds = JSON.parse(readFileSync(`${process.env.LOGIN_CREDENTIALS_DIR || '/run'}/${kind}.json`));
    const context = await browser.newContext();
    try {
        const page = await context.newPage();
        if (kind === 'account') {
            await page.goto(web + '/?lang=en');
            await page.locator('header').getByRole('link', {name:'Sign in'}).waitFor();
        }
        const card = `${web}/events/print-studio?lang=ru#program`;
        await page.goto(card);
        const personal = () => page.evaluate(async api =>
            (await fetch(`${api}/api/v1/me/events`, {credentials: 'include'})).status, api);
        assert.equal(await personal(), 401);
        await page.waitForFunction(() => document.querySelector('a[href*="returnTo"]')?.href.includes('%23program'));
        const nav = page.getByRole('navigation').first();
        await nav.getByRole('link', {name:'Войти', exact:true}).waitFor();
        assert.equal(await nav.getByText('Мои мероприятия').count(), 0);
        assert.equal(await nav.getByRole('link', {name:'Участники',exact:true}).count(), 0);
        await nav.getByRole('link', {name:'Войти', exact:true}).click();
        await page.getByLabel('Email').fill(creds.email);
        await page.getByLabel('Пароль').fill(creds.password);
        await page.getByRole('button', {name:'Войти', exact:true}).click();
        await page.waitForURL(card);
        assert.equal(await personal(), 200);
        await nav.getByText('Мои мероприятия').waitFor();
        assert.equal(await nav.getByRole('link', {name:'Участники',exact:true}).count(), kind === 'account' ? 0 : 1);
        const session = (await context.cookies()).find(cookie =>
            cookie.name === '__Host-eventhub' && cookie.domain === new URL(api).hostname);
        assert.ok(session?.secure && session.httpOnly && session.sameSite === 'Lax' && session.path === '/');
        if (kind === 'organizer' && new URL(web).protocol === 'http:') {
            const participants = page.waitForResponse(response => response.url().startsWith(`${api}/api/v1/organizer/events/print-studio/participants`));
            await page.goto(`${web}/organizer/events`);
            assert.equal((await participants).status(), 200);
            await page.getByRole('heading', {name:'Участники', exact:true}).waitFor();
        }
        const sample = process.env.REVIEW_ONLINE === '1';
        const result = await page.evaluate(async ({api,sample}) => {
            const read = path => fetch(api+'/api/v1/organizer/events'+path,{credentials:'include'});
            const list = await read('');
            const ids = list.ok ? (await list.json()).events.map(row => row.id).sort() : [];
            const statuses = [];
            for (const id of ['print-studio','city-archive','draft-session',...(sample ? ['review-online'] : [])]) {
                statuses.push((await read(`/${id}/participants`)).status);
            }
            return {status:list.status,ids,statuses};
        }, {api,sample});
        const expected = {
            account: {status:403,ids:[],statuses:[403,403,403]},
            organizer: {status:200,ids:['print-studio'],statuses:[200,403,403]},
            admin: {status:200,ids:['city-archive','draft-session','print-studio'],statuses:[200,200,200]},
        };
        if (kind === 'admin') {
            const catalog = await page.request.get(`${api}/api/v1/events`);
            assert.ok(catalog.ok());
            for (const {id} of await catalog.json()) {
                if (/^dev-(open|paid)-meeting(?:-\d+)?$/.test(id)) expected.admin.ids.push(id);
            }
        }
        if (sample) {
            for (const role of ['organizer','admin']) expected[role].ids.push('review-online');
            for (const role of Object.keys(expected)) expected[role].statuses.push(role === 'account' ? 403 : 200);
        }
        expected[kind].ids.sort();
        assert.deepEqual(result, expected[kind]);
        if (kind === 'account') {
            const detail = '/me/events/print-studio?lang=en';
            await page.route(`${api}/api/v1${detail.split('?')[0]}`, route => route.abort());
            await page.goto(web + detail);
            await page.getByRole('alert').filter({hasText:'Could not load data.'}).waitFor();
            assert.equal(page.url(), web + detail);
            await page.unroute(`${api}/api/v1${detail.split('?')[0]}`);
            await context.clearCookies();
            await page.getByRole('button', {name:'Retry'}).click();
            await page.waitForURL(u => u.pathname === '/login' && u.searchParams.get('returnTo') === detail);
            await page.getByLabel('Email').fill(creds.email);
            await page.getByLabel('Password').fill(creds.password);
            await page.getByRole('button', {name:'Sign in'}).click();
            await page.waitForURL(web + detail);
            await nav.getByText('My events').waitFor();
            await context.clearCookies();
            await page.goto(web + '/me/events');
            await page.waitForURL(u => u.pathname === '/login' && u.searchParams.get('returnTo') === '/me/events');
            await page.goto(web + '/login?returnTo=https%3A%2F%2Fexample.invalid');
            assert.equal(await page.getByRole('link', {name:'Назад'}).getAttribute('href'), '/');
        }
        console.log(`${kind}: вход через форму, возврат на карточку и область доступа проверены.`);
    } finally { await context.close(); }
}
(async () => {
    const browser = await chromium.launch(process.platform === 'win32'
        ? {channel:'msedge', headless:false} : {executablePath:'/usr/bin/chromium'});
    console.log(`Браузер: ${browser.version()}, сайт: ${web}`);
    try {
        for (const kind of ['account','organizer','admin']) await check(browser,kind);
    } finally { await browser.close(); }
})().catch(error => {
    console.error('Проверка входа в Chromium не прошла:', error.stack);
    process.exitCode = 1;
});
