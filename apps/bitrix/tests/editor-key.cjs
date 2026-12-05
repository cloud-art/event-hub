// Только для копии CMS; используются права переданного редактора без их изменения.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
    const [block, id] = process.argv.slice(2);
    const {CMS_EDITOR_LOGIN: login, CMS_EDITOR_PASSWORD: password} = process.env;
    assert.ok(process.env.ISOLATED_AUDIT_TEST === '1' && /^\d+$/.test(block) && /^\d+$/.test(id));
    assert.ok(login && login !== 'admin' && password);
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        const url = `http://cms:8080/bitrix/admin/iblock_element_edit.php?IBLOCK_ID=${block}&type=eventhub&ID=${id}&lang=ru`;
        await page.goto(url,{waitUntil:'domcontentloaded'});
        await page.locator('[name=USER_LOGIN]:visible').fill(login);
        await page.locator('[name=USER_PASSWORD]:visible').fill(password);
        await page.locator('[name=USER_PASSWORD]:visible').press('Enter');
        await page.locator('[name=NAME]:visible').waitFor();
        const save = page.locator('[name=save]:visible');
        assert.ok(await save.isEnabled(), 'Редактор не может сохранить форму');
        const key = page.locator('input:is([name=XML_ID],[name=EXTERNAL_ID]):not([type=hidden])').first();
        if (!await key.count() || !await key.isEditable()) {
            console.log('В штатной форме редактора нет доступного поля внешнего кода.');
            return;
        }
        if (!await key.isVisible()) {
            const tab = await key.locator('xpath=ancestor::*[starts-with(@id,"edit") and contains(@class,"adm-detail-content")][1]').getAttribute('id');
            await page.locator(`[id="tab_cont_${tab}"]`).click();
        }
        const original = await key.inputValue();
        await key.fill(`audit-change-${id}`);
        await save.click();
        await page.getByText('Нельзя изменить внешний код существующего мероприятия.', {exact:false}).first().waitFor();
        await page.goto(url,{waitUntil:'domcontentloaded'});
        assert.equal(await key.inputValue(), original);
        console.log('Попытка смены из формы отклонена, исходный ключ сохранён.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
