const { chromium } = require('/opt/node_modules/playwright-core');
const assert = require('node:assert/strict');

(async () => {
    const forms = JSON.parse(process.argv[1]);
    const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        const base = 'http://cms:8080/bitrix/admin/';
        await page.goto(base + 'index.php?lang=ru');
        await page.locator('[name=USER_LOGIN]:visible').fill('admin');
        const password = page.locator('[name=USER_PASSWORD]:visible');
        await password.fill(process.env.BX_ADMIN_PASSWORD);
        await password.press('Enter');
        await page.getByText('Выйти', { exact: true }).first().waitFor();
        for (const { block, id, fields } of forms) {
            const url = `${base}iblock_element_edit.php?IBLOCK_ID=${block}&type=eventhub&ID=${id}&lang=ru`;
            for (const verify of [false, true]) {
                await page.goto(url);
                for (const [prop, value] of Object.entries(fields)) {
                    const multiple = Array.isArray(value);
                    const name = prop === 'NAME' ? '[name="NAME"]' :
                        `[name^="PROP[${prop}]"]` + (multiple ? '[name$="[DESCRIPTION]"]' : '');
                    const inputs = page.locator(`input${name}:visible, textarea${name}:visible`);
                    for (const [i, text] of (multiple ? value : [value]).entries()) {
                        const input = inputs.nth(i);
                        if (verify) assert.equal(await input.inputValue(), text, `ID=${id}, PROP=${prop}`);
                        else await input.fill(text);
                    }
                }
                if (!verify) await Promise.all([page.waitForNavigation(), page.locator('input[name=save]:visible').click()]);
            }
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
