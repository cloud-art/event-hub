const { chromium } = require("/opt/node_modules/playwright-core");

(async () => {
  const [block, id, expected] = process.argv.slice(2);
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", args: ["--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    await page.goto("http://cms:8080/bitrix/admin/index.php?lang=ru");
    await page.locator("[name=USER_LOGIN]:visible").fill("admin");
    const password = page.locator("[name=USER_PASSWORD]:visible");
    await password.fill(process.env.BX_ADMIN_PASSWORD);
    await password.press("Enter");
    await page.getByText("Выйти", { exact: true }).first().waitFor();
    await page.goto(`http://cms:8080/bitrix/admin/iblock_element_edit.php?IBLOCK_ID=${Number(block)}&type=eventhub&ID=${Number(id)}&lang=ru`);
    await page.getByText("Доставка на сайт", { exact: true }).first().click();
    await page.getByText(expected, { exact: true }).waitFor();
    console.log(expected);
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
