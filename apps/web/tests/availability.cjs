const { chromium } = require('/opt/node_modules/playwright-core');
const { createInterface } = require('node:readline');

(async () => {
    const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--disable-dev-shm-usage'] });
    const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
    try {
        const page = await browser.newPage();
        const path = '/api/events/print-studio/availability';
        const changed = () => page.waitForResponse(r => r.url().endsWith(path) && r.status() === 200);
        const free = page.getByText('Зал: свободных мест: 1', { exact: true });
        const full = page.getByText('Зал: Нет свободных мест', { exact: true });
        await page.goto('http://web:3000/events/print-studio', { waitUntil: 'domcontentloaded' });
        await free.waitFor();
        for (const [action, target] of [['allocate', full], ['release', free]]) {
            await changed();
            // Запускаем команду сразу после чтения: в замер входит и вызов операции.
            const start = performance.now();
            console.log(action);
            if ((await input.next()).value !== 'ok') throw Error('Команда не подтверждена');
            await target.waitFor({ timeout: Math.max(1, 5000 - (performance.now() - start)) });
            const elapsed = performance.now() - start;
            if (elapsed > 5000) throw Error('Превышено пять секунд');
            console.log(`${action}: ${Math.ceil(elapsed)} мс`);
        }
        await page.route('**' + path, route => route.fulfill({ status: 503, body: '' }));
        const unknown = page.getByText('Число свободных мест в зале неизвестно.', { exact: true });
        await unknown.waitFor({ timeout: 5000 });
        await page.unroute('**' + path);
        await free.waitFor({ timeout: 5000 });
        await page.route('**' + path, route => route.fulfill({ json: { remaining: null } }));
        await unknown.waitFor({ timeout: 5000 });
        console.log('Неизвестный остаток отличен от нуля, восстановление проверено.');
    } finally {
        await browser.close();
        process.stdin.destroy();
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
