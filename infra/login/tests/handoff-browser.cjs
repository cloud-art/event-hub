const assert = require('node:assert/strict');
const fs = require('node:fs');
const {setTimeout: delay} = require('node:timers/promises');
const {chromium} = require('playwright-core');
const [mode, run] = process.argv.slice(2);
const {WEB, API, GATEWAY, MAILPIT} = process.env;
const email = i => `route-${run}-${i}@example.invalid`;

async function route(browser) {
    const observed = [];
    const saved = mode==='verify' ? JSON.parse(fs.readFileSync('/state/result.json')) : null;
    const events = saved ? saved.map(row => row.event) : [process.env.DEV_FREE_ID,process.env.DEV_PAID_ID];
    if (mode!=='roles') {
        assert.match(events[0], /^dev-open-meeting(?:-\d+)?$/);
        assert.deepEqual(events,[events[0],events[0].replace('dev-open-', 'dev-paid-')]);
    }
    for (const role of (mode==='roles' || !process.env.SNAPSHOT_ROUTE ? ['account','organizer','admin'] : ['account'])) {
        const creds = JSON.parse(fs.readFileSync(`/run/${role}.json`));
        const ctx = await browser.newContext({serviceWorkers:'block'});
        await ctx.route('**/*', req => [WEB, API, GATEWAY].includes(new URL(req.request().url()).origin)
            ? req.continue() : req.abort());
        const p = await ctx.newPage();
        await p.goto(WEB+'/login?returnTo=%2Fme%2Fevents');
        await p.getByLabel('Email').fill(creds.email);
        await p.getByLabel('Пароль').fill(creds.password);
        await p.getByRole('button',{name:'Войти',exact:true}).click();
        await p.waitForURL(WEB+'/me/events');
        if (mode==='roles' || !process.env.SNAPSHOT_ROUTE) for (const [j,key] of ['print-studio','city-archive'].entries()) {
            const status = await p.evaluate(async url => (await fetch(url,{credentials:'include',redirect:'error'})).status,
                `${API}/api/v1/organizer/events/${key}/participants`);
            console.log(`${role} ${key}: HTTP ${status}`);
            assert.equal(status,role==='admin' || (role==='organizer' && j===0) ? 200 : 403);
        }
        if (role==='account' && mode!=='roles') for (const [i,key] of events.entries()) {
            const card = '/events/'+key;
            let groupId = saved?.[i]?.groupId ?? null;
            if (mode==='create') {
                await p.goto(WEB+card);
                await p.getByRole('button',{name:'Записаться',exact:true}).click();
                const ownSeat = p.getByLabel('Я участвую');
                if (await ownSeat.count()) await ownSeat.uncheck();
                await p.getByLabel('Имя',{exact:true}).fill('Проверка');
                await p.getByLabel('Email',{exact:true}).fill(email(i));
                const checkout = i && p.waitForResponse(r=>r.request().method()==='POST' &&
                    r.url()===API+'/api/v1'+card+'/paid-checkout');
                const [,response] = await Promise.all([p.getByRole('button',{name:i?'Забронировать группу':'Подтвердить запись'}).click(), checkout]);
                if (i) {
                    groupId = (await response.json()).groupId;
                    assert.ok(groupId);
                    const pay = p.getByRole('link',{name:'Перейти к оплате'});
                    const target = new URL(await pay.getAttribute('href'));
                    assert.equal(target.origin,GATEWAY);
                    assert.match(target.pathname,/^\/pay\/[^/]+$/);
                    await pay.click();
                    await p.getByRole('button',{name:'Оплатить'}).click();
                    await p.waitForURL(WEB+'/me'+card);
                    await p.getByText('Запись подтверждена',{exact:true}).first().waitFor();
                } else await p.getByText(/Запись подтверждена. Участников: 1/).waitFor();
            }
            await p.goto(WEB+'/me/events');
            await p.locator(`main a[href^="/me${card}"]`).first().click();
            await p.getByRole('listitem').filter({hasText:email(i)}).first().waitFor();
            const data = await p.evaluate(async url => {
                const r = await fetch(url,{credentials:'include',redirect:'error'});
                if (!r.ok) throw Error(`HTTP ${r.status}`);
                return r.json();
            },API+'/api/v1/me'+card);
            const rows = data.registrations.filter(r => r.email===email(i));
            assert.equal(rows.length,1);
            assert.ok(rows[0].id);
            const payments = (data.payments || []).map(({groupId,status})=>({groupId,status}));
            if (i) assert.ok(payments.some(x=>x.groupId===groupId && x.status==='confirmed'));
            let letters = [];
            for (let n=0;n<40;n++) {
                const url = new URL('/api/v1/search',MAILPIT);
                url.searchParams.set('query','to:'+email(i));
                const res = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)});
                assert.equal(res.status,200);
                letters = (await res.json()).messages.filter(m=>m.Subject==='Запись подтверждена');
                if (letters.length) break;
                await delay(1000);
            }
            assert.equal(letters.length,1);
            assert.deepEqual(letters[0].To.map(x=>x.Address),[email(i)]);
            observed.push({event:key,registration:rows[0].id,groupId,payments,letter:letters[0].ID});
        }
        await ctx.close();
    }
    if (mode==='roles') { console.log('Область доступа трёх ролей проверена.'); return; }
    if (mode==='create') fs.writeFileSync('/state/result.json',JSON.stringify(observed),{flag:'wx',mode:0o600});
    else assert.deepEqual(observed,saved);
    console.log('Обе записи, оплата, два письма и границы ролей проверены: '+mode);
}
(async()=>{
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    try { await route(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err.name+': проверка не прошла, строка '+(err.stack?.match(/route\.cjs:\d+/)?.[0] || 'не определена'));process.exitCode=1;});
