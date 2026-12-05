const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { access, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

const card = 'https://web.eventhub.test/events/print-studio';
const dir = '/run/observations';
async function wait(name) {
    const until = Date.now() + 600000;
    while (Date.now() < until) {
        try { await access(`${dir}/${name}`); return; } catch { await delay(150); }
    }
    throw Error(`Нет сигнала ${name}`);
}
async function resources(page, previous = {}) {
    const current = await page.locator('script[src],link[rel=stylesheet]').evaluateAll(nodes =>
        [...new Set(nodes.map(n => n.src || n.href).filter(s => new URL(s).pathname.startsWith('/_next/static/')))]);
    assert.ok(current.length);
    const urls = new Set([...current,...Object.keys(previous).map(p=>new URL(p,card).href)]);
    const hashes = {};
    for (const url of urls) {
        const response = await page.request.get(url);
        assert.equal(response.status(), 200);
        assert.match(response.headers()['content-type'], /javascript|css/i);
        const bytes = await response.body();
        assert.ok(bytes.length);
        const key = new URL(url).pathname;
        hashes[key] = createHash('sha256').update(bytes).digest('hex');
        if (previous[key]) assert.equal(hashes[key],previous[key],key);
    }
    return hashes;
}
async function open(browser) {
    const page = await browser.newPage();
    const response = await page.goto(card);
    assert.equal(response.status(), 200);
    await page.getByRole('heading', {name:'Студия печатной графики', exact:true}).waitFor();
    const version = await page.evaluate(() => JSON.parse(document.querySelector('#__NEXT_DATA__').textContent).buildId);
    assert.ok(version);
    return {page, version, hashes:await resources(page)};
}
async function navigate(tab) {
    const errors = [];
    tab.page.on('pageerror', e => errors.push(e.name));
    tab.page.on('response', r => { if (r.url().includes('/_next/') && r.status() >= 400) errors.push(r.status()); });
    await tab.page.getByRole('region',{name:'Участие',exact:true}).getByRole('link',{name:'Войти',exact:true}).click();
    await tab.page.waitForURL(u => u.pathname === '/login' && u.searchParams.get('returnTo') === '/events/print-studio');
    await tab.page.getByLabel('Email',{exact:true}).waitFor();
    assert.deepEqual(errors, []);
}
(async () => {
    const browser = await chromium.launch({executablePath:'/usr/bin/chromium'});
    try {
        const old = await open(browser);
        await writeFile(`${dir}/browser-ready`, old.version);
        await wait('released');
        const next = await open(browser);
        assert.notEqual(old.version, next.version);
        await resources(old.page,old.hashes);
        await navigate(old);
        await writeFile(`${dir}/browser-switched`,next.version);
        await wait('rolled-back');
        const restored = await open(browser);
        assert.equal(restored.version,old.version);
        await resources(restored.page,old.hashes);
        await resources(next.page,next.hashes);
        await navigate(next);
        await writeFile(`${dir}/browser.json`,JSON.stringify({old:old.version,candidate:next.version,
            restored:restored.version,oldAssets:old.hashes,candidateAssets:next.hashes,oldTabsNavigated:2}));
    } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
