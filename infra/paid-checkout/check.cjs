const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {chromium} = require('playwright-core');
const web = 'https://web.eventhub.test';
const api = 'https://api.eventhub.test/api/v1';
const event = '/events/print-studio';
const pay = 'http://pay.eventhub.test:8080';
const emails = ['first@example.invalid', 'second@example.invalid'];
const account = JSON.parse(readFileSync('/run/account.json'));
const json = async url => {
    const r = await fetch(url, {signal: AbortSignal.timeout(5000)});
    assert.equal(r.status, 200, url);
    return r.json();
};
async function until(read, check) {
    for (let i = 0; ; i++) {
        const value = await read();
        try { check(value); return value; } catch (e) { if (i === 40) throw e; }
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
}
const remaining = async () => (await json('http://api:8080/api/v1'+event+'/availability')).remaining;
const state = () => json(pay+'/_admin/state');
const mail = async () => {
    const root = 'http://mailpit:8025/api/v1';
    const rows = [];
    for (const item of (await json(root+'/messages')).messages) {
        if (item.Subject === 'Подтвердите email') continue;
        const m = await json(root+'/message/'+item.ID);
        assert.equal(m.To.length,1);
        assert.equal(m.Cc?.length ?? 0,0);
        assert.equal(m.Bcc?.length ?? 0,0);
        rows.push(m.Subject+':'+m.To[0].Address);
    }
    return rows.sort();
};
async function run(browser) {
    const page = await browser.newPage();
    const card = web+event, detail = web+'/me'+event;
    const facts = x => console.log(JSON.stringify(x));
    const content = await json('http://api:8080/api/v1'+event);
    assert.equal(Number(content.price), 125);
    assert.ok(Date.parse(content.startsAt) > Date.now()+86400000);
    assert.equal(await remaining(), 2);
    assert.deepEqual(Object.keys((await state()).payments), []);
    assert.deepEqual(await mail(), []);
    facts({card, startsAt:content.startsAt, price:content.price, remaining:2});
    await page.goto(card);
    await page.getByRole('link',{name:'Войти',exact:true}).click();
    await page.getByLabel('Email').fill(account.email);
    await page.getByLabel('Пароль').fill(account.password);
    await page.getByRole('button',{name:'Войти',exact:true}).click();
    await page.waitForURL(card);
    await page.getByRole('heading',{name:'Платная запись'}).waitFor();
    await page.getByRole('button',{name:'Добавить участника'}).click();
    for (const [i,email] of emails.entries()) {
        const row = page.getByRole('group',{name:`Участник ${i+1}`,exact:true});
        await row.getByLabel('Имя').fill(`Участник ${i+1}`);
        await row.getByLabel('Email').fill(email);
    }
    await page.getByText(/Итого:\s*250,00/).waitFor();
    const [post] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/paid-checkout') && r.request().method()==='POST'),
        page.getByRole('button',{name:'Перейти к оплате'}).click(),
    ]);
    assert.equal(post.status(),200);
    await page.waitForURL(pay+'/pay/*');
    const confirmationUrl = page.url();
    const paymentId = new URL(confirmationUrl).pathname.split('/').pop();
    const groupId = (await state()).payments[paymentId].metadata.order_id;
    assert.ok(groupId);
    facts({groupId,paymentId,confirmationUrl});
    await page.getByRole('button',{name:'Оплатить'}).click();
    await page.waitForURL(detail);
    await page.getByText('Запись подтверждена',{exact:true}).waitFor();
    const replay = await page.evaluate(async ({url,key,body}) => {
        const r = await fetch(url,{method:'POST',credentials:'include',headers:{
            'Content-Type':'application/json','Idempotency-Key':key},body});
        return {code:r.status,body:await r.json()};
    }, {url:post.url(),key:post.request().headers()['idempotency-key'],body:post.request().postData()});
    assert.ok([200,202].includes(replay.code));
    assert.equal(replay.body.groupId,groupId);
    const confirmed = emails.map(e => `Запись подтверждена:${e}`).sort();
    await until(mail, rows => assert.deepEqual(rows,confirmed));
    assert.equal(await remaining(),0);
    const row = page.getByRole('listitem').filter({has:page.getByText(emails[0],{exact:true})});
    await row.getByRole('button',{name:'Отменить запись'}).click();
    const [del] = await Promise.all([
        page.waitForResponse(r => r.request().method()==='DELETE'),
        row.getByRole('button',{name:'Подтвердить отмену'}).click(),
    ]);
    assert.equal(del.status(),204);
    assert.equal(await page.evaluate(async url => (await fetch(url,{method:'DELETE',credentials:'include'})).status,del.url()),204);
    await page.getByText(`${emails[0]}: Стоимость места возвращена`).waitFor();
    const result = await page.evaluate(async url => (await fetch(url,{credentials:'include'})).json(),api+'/me'+event);
    assert.deepEqual(result.registrations.map(r => r.email),[emails[1]]);
    assert.deepEqual(result.payments,[{groupId,status:'confirmed',canceledSeats:[{email:emails[0],status:'refunded'}]}]);
    const gateway = await until(state, s => {
        const receipts = s.deliveries.filter(d => d.object_id===paymentId && d.event==='payment.succeeded' && d.ok);
        assert.deepEqual([...new Set(receipts.map(d => d.copy))].sort(),['duplicate','original']);
    });
    assert.deepEqual(Object.keys(gateway.payments),[paymentId]);
    const payment = gateway.payments[paymentId];
    assert.deepEqual([payment.status,payment.amount,payment.refunded],['succeeded',25000,12500]);
    const refunds = Object.values(gateway.refunds);
    assert.equal(refunds.length,1);
    assert.deepEqual([refunds[0].payment_id,refunds[0].amount,refunds[0].status],[paymentId,12500,'succeeded']);
    const expected = [...confirmed,`Запись отменена:${emails[0]}`,`Запись отменена:${account.email}`,
        `Оплата возвращена:${account.email}`].sort();
    const letters = await until(mail, rows => assert.deepEqual(rows,expected));
    assert.equal(await remaining(),1);
    facts({groupId,paymentId,refundId:refunds[0].id,paid:250,refunded:125,remaining:1,
        registration:result.registrations[0],letters,checkoutReplay:replay.code,cancellationReplay:204,
        deliveries:gateway.deliveries.map(({event_id,event,copy,status})=>({event_id,event,copy,status}))});
}
(async () => {
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    try { await run(browser); } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
