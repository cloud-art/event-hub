const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createInterface} = require('node:readline');
const {setTimeout: delay} = require('node:timers/promises');
const {chromium, request} = require('playwright-core');

async function run() {
    const url = 'http://cms:8080/bitrix/admin/eventhub_organizer.php';
    const key = process.env.REVIEW_EVENT;
    assert.match(key, /^audit-[0-9a-f]{24}$/);
    const event = '/api/v1/organizer/events/'+key;
    const creds = kind => JSON.parse(readFileSync(`/run/${kind}.json`));
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    const api = await request.newContext({baseURL:'http://api:8080', timeout:4000});
    const control = createInterface({input:process.stdin});
    const replies = control[Symbol.asyncIterator]();
    async function command(name) {
        console.log('CONTROL '+name);
        assert.deepEqual(await replies.next(), {value:'OK '+name, done:false});
    }
    const sessions = [];
    try {
        async function login(kind) {
            const result = await api.post('/api/v1/sessions/token', {data:creds(kind)});
            assert.equal(result.status(), 200);
            const {access_token} = await result.json();
            assert.ok(access_token);
            const options = {headers:{Authorization:`Bearer ${access_token}`}};
            sessions.push(options);
            return options;
        }
        const organizer = await login('organizer');
        const admin = await login('admin');
        const foreign = '/api/v1/organizer/events/city-archive/participants';
        assert.equal((await api.get(foreign, organizer)).status(), 403);
        assert.equal((await api.get(foreign, admin)).status(), 200);
        const importBy = performance.now() + 60000;
        while ((await api.get(event+'/participants', organizer)).status() !== 200) {
            assert.ok(performance.now() < importBy, 'Новое назначение не импортировано');
            await delay(500);
        }
        const bulk = process.env.REVIEW_EXPORT_15000 === '1';
        if (bulk) {
            const result = await api.get('/api/v1/organizer/events', admin);
            assert.equal(result.status(), 200);
            const ids = (await result.json()).events.map(e => e.id);
            assert.ok(ids.includes(key) && ids.includes('city-archive'));
            await command('seed');
        }
        async function exported(includeCancelled) {
            const job = await api.post(event+'/exports?includeCancelled='+includeCancelled, organizer);
            assert.equal(job.status(), 202);
            const file = `${event}/exports/${(await job.json()).id}/file`;
            let response;
            const readyBy = performance.now() + 60000;
            do {
                response = await api.get(file, organizer);
                if (response.status() === 200) break;
                assert.equal(response.status(), 409);
                await delay(500);
            } while (performance.now() < readyBy);
            assert.equal(response.status(), 200);
            const csv = (await response.body()).toString();
            assert.ok(csv.startsWith('\uFEFFИмя;E-mail;Статус;"Дата записи"\r\n'));
            if (bulk) {
                const records = csv.trimEnd().split('\r\n').slice(1);
                assert.equal(records.length, includeCancelled ? 15000 : 14999);
                const members = new Set(records.map(line => line.split(';')[1]));
                for (let i=1; i<=records.length; i++) assert.ok(members.has(i+'@example.invalid'));
                assert.equal(records.filter(line=>line.includes(';15000@example.invalid;Отменена;')).length,includeCancelled);
            }
            return file;
        }
        const file = await exported(1);
        if (bulk) {
            await exported(0);
            console.log('Администратор видит оба события. CSV с отменами: 15 000; без отмен: 14 999.');
        }

        const page = await browser.newPage();
        page.setDefaultTimeout(20000);
        await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin
            ? route.continue() : route.abort());
        await page.goto(url, {waitUntil:'commit'});
        await page.locator('[name=USER_LOGIN]:visible').fill(creds('organizer').email.split('@')[0]);
        await page.locator('[name=USER_PASSWORD]:visible').fill(creds('organizer').password);
        await page.locator('[name=USER_PASSWORD]:visible').press('Enter');
        const form = page.locator('form:has([name=capacity])').filter({has:page.getByRole('heading', {name:key,exact:true})});
        await form.waitFor();
        assert.equal(await form.count(), 1);
        const original = await form.evaluate(el => Object.fromEntries(new FormData(el)));
        const changed = {...original, capacity:original.capacity === '8' ? '9' : '8',
            published:original.published === 'Y' ? 'N' : 'Y'};
        const submit = fields => page.request.post(url, {form:fields, maxRedirects:0});
        assert.ok([301,302,303].includes((await submit(changed)).status()));
        try {
            await page.reload({waitUntil:'domcontentloaded'});
            assert.equal(await form.locator('[name=capacity]').inputValue(), changed.capacity);
            assert.equal(await form.locator('[name=published]').inputValue(), changed.published);
        } finally {
            assert.ok([301,302,303].includes((await submit(original)).status()));
        }
        await page.reload({waitUntil:'domcontentloaded'});
        const stale = await form.evaluate(el => Object.fromEntries(new FormData(el)));
        assert.equal(stale.capacity, original.capacity);
        assert.equal(stale.published, original.published);

        for (const [action, expected] of [['stop',403],['start',200]]) {
            await command(action);
            const deadline = performance.now() + 60000;
            let statuses;
            do {
                statuses = [(await api.get(event+'/participants', organizer)).status(),
                    (await api.get(file, organizer)).status()];
                if (statuses.every(status => status === expected)) break;
                await delay(500);
            } while (performance.now() < deadline);
            assert.deepEqual(statuses, [expected, expected]);
        }
        const start = performance.now();
        await command('revoke');
        do {
            const list = await api.get(event+'/participants', organizer);
            const oldFile = await api.get(file, organizer);
            if (list.status() === 403 && oldFile.status() === 403) {
                const denied = await submit(stale);
                assert.equal(denied.status(), 403);
                assert.match(await denied.text(), /Назначение недействительно/);
                const ms = performance.now() - start;
                assert.ok(ms <= 60000);
                assert.equal((await api.get(event+'/participants', admin)).status(), 200);
                console.log(`Список, готовый файл и старая форма закрыты за ${Math.ceil(ms)} мс от начала отзыва.`);
                return;
            }
            assert.ok([200,403].includes(list.status()) && [200,403].includes(oldFile.status()));
            await delay(500);
        } while (performance.now() - start < 60000);
        throw Error('Отказ не подтверждён за минуту.');
    } finally {
        control.close();
        for (const session of sessions) await api.delete('/api/v1/sessions/token', session);
        await api.dispose();
        await browser.close();
    }
}
run().catch(error => {console.error(error.message); process.exitCode = 1;});
