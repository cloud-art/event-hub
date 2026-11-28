// Запускается только при приёмке на отдельных томах.
const { chromium } = require('/opt/node_modules/playwright-core');
const [block, id, name, prop, value, withdraw] = process.argv.slice(1);
(async () => {
    const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--disable-dev-shm-usage'] });
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        const base = 'http://cms:8080/bitrix/admin/';
        await page.goto(base + 'index.php?lang=ru');
        await page.locator('[name=USER_LOGIN]:visible').fill('admin');
        const password = page.locator('[name=USER_PASSWORD]:visible');
        await password.fill(process.env.BX_ADMIN_PASSWORD);
        await password.press('Enter');
        await page.getByText('Выйти', { exact: true }).first().waitFor();
        await page.goto(base + `iblock_element_edit.php?IBLOCK_ID=${block}&type=eventhub&ID=${id}&lang=ru`);
        await page.locator('[name=NAME]:visible').fill(name);
        if (prop) await page.locator(`input[name^="PROP[${prop}]"]:visible`).first().fill(value);
        const active = page.locator('input[type=checkbox][name=ACTIVE]');
        if (await active.isChecked() !== (withdraw !== 'yes')) {
            await page.locator(`label[for="${await active.getAttribute('id')}"]`).click();
        }
        const start = Date.now();
        await Promise.all([page.waitForNavigation(), page.locator('input[name=save]:visible').click()]);
        console.log(start);
    } finally {
        await browser.close();
    }
})().catch(err => { console.error(err.message); process.exitCode = 1; });
