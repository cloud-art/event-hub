const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {chromium} = require('playwright-core');
const web = 'https://web.eventhub.test';
const account = JSON.parse(readFileSync('/run/account.json'));
const detail = '/me/events/print-studio';
const colleague = 'second@example.invalid';

async function login(page, email) {
    await page.goto(`${web}/login?returnTo=${encodeURIComponent(detail)}`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Пароль').fill(account.password);
    await page.getByRole('button',{name:'Войти',exact:true}).click();
    await page.waitForURL(web+detail);
}

async function submit(page, emails, expectedStatus, error) {
    await page.goto(web+'/events/city-archive');
    await page.getByRole('button',{name:'Записаться',exact:true}).click();
    await page.getByLabel('Я участвую').uncheck();
    for (const [i,email] of emails.entries()) {
        if (i) await page.getByRole('button',{name:'Добавить участника'}).click();
        const row = page.getByRole('group',{name:`Участник ${i+1}`,exact:true});
        await row.getByLabel('Имя').fill(`Коллега ${i+1}`);
        await row.getByLabel('Email').fill(email);
    }
    const [response] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/city-archive/registrations') && r.request().method()==='POST'),
        page.getByRole('button',{name:'Подтвердить запись'}).click(),
    ]);
    assert.equal(response.status(),expectedStatus);
    const result = await response.json();
    if (error) assert.equal(result.error,error);
    else assert.equal(result.status,'confirmed');
}

(async () => {
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    try {
        const payer = await browser.newPage();
        assert.equal((await payer.goto(web+'/events/print-studio')).status(),410);
        await login(payer,account.email);
        await payer.getByText(colleague,{exact:true}).first().waitFor();
        await payer.getByText('first@example.invalid: Стоимость места возвращена').waitFor();
        const invited = await browser.newPage();
        await login(invited,colleague);
        await invited.getByRole('heading',{level:1}).waitFor();
        const personal = await invited.evaluate(async () => {
            const r = await fetch('https://api.eventhub.test/api/v1/me/events/print-studio',{credentials:'include'});
            if (!r.ok) throw Error(`HTTP ${r.status}`);
            return r.json();
        });
        assert.equal(personal.isParticipant,true);
        assert.equal(personal.isBooker,false);
        const members = Array.from({length:10},(_,i)=>`free-${i}@example.invalid`);
        const inbox = async () => {
            const response = await fetch('http://mailpit:8025/api/v1/messages?limit=100',{signal:AbortSignal.timeout(5000)});
            assert.equal(response.status,200);
            return (await response.json()).messages;
        };
        const earlier = new Set((await inbox()).map(m => m.ID));
        await submit(invited,members.slice(0,9),200);
        await submit(invited,[members[0].toUpperCase()],409,'duplicate');
        await submit(invited,[members[9],'overflow@example.invalid'],409,'group_limit');
        await submit(invited,[members[9]],200);
        await invited.goto(web+'/me/events/city-archive');
        for (const email of members) await invited.getByText(email,{exact:true}).first().waitFor();
        const inventory = await fetch('http://api:8080/api/v1/events/city-archive/availability',{signal:AbortSignal.timeout(5000)});
        assert.equal((await inventory.json()).remaining,10);
        const deadline = Date.now()+40000;
        let letters;
        do {
            letters = (await inbox()).filter(m => !earlier.has(m.ID));
            if (letters.length >= members.length) break;
            await new Promise(resolve => setTimeout(resolve,500));
        } while (Date.now()<deadline);
        assert.deepEqual(letters.map(m => {
            assert.equal(m.Subject,'Запись подтверждена');
            assert.equal(m.To.length,1);
            assert.equal(m.Cc?.length ?? 0,0);
            assert.equal(m.Bcc?.length ?? 0,0);
            return m.To[0].Address;
        }).sort(),[...members].sort());
        console.log('Снятая карточка: 410 гостю, кабинеты доступны. Бесплатная группа: 9 + 1; дубль и 9 + 2 отклонены.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
