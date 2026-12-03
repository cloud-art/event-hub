const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require("/opt/node_modules/playwright-core");

const web = "https://web.eventhub.test", api = "https://api.eventhub.test/api/v1";
const query = "?lang=en&from=2000-01-01&sort=start";
async function direct(path, init) {
  return fetch(api + path, { ...init, redirect: "error", signal: AbortSignal.timeout(10000) });
}
async function main() {
  const accounts = JSON.parse(readFileSync(0, "utf8"));
  const guest = await direct("/me/events");
  assert.equal(guest.status, 401);
  assert.deepEqual(await guest.json(), { error: "authentication_required" });
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    const publicPage = await browser.newPage({ ignoreHTTPSErrors: true });
    await publicPage.goto(web + "/" + query);
    const ids = await publicPage.locator('main a[href^="/events/"]').evaluateAll(links =>
      links.map(a => new URL(a.href).pathname.split("/").pop()));
    assert.ok(accounts.every(a => ids.includes(a.event)));
    const catalog = await direct("/events" + query);
    assert.equal(catalog.status, 200);
    assert.deepEqual(ids, (await catalog.json()).map(e => e.id));
    console.log("Подборка:", ids.join(", "));
    await publicPage.close();
    for (const [i, { email, password, event, registration }] of accounts.entries()) {
      const peer = accounts[1 - i];
      const token = await direct("/sessions/token", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }) });
      assert.equal(token.status, 200);
      const headers = { Authorization: `Bearer ${(await token.json()).access_token}` };
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      await page.goto(web + "/login?returnTo=/me/events");
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Пароль").fill(password);
      await page.getByRole("button", { name: "Войти", exact: true }).click();
      const compare = async (path, status) => {
        const fromSite = await page.evaluate(async url => {
          const response = await fetch(url, { credentials: "include", cache: "no-store" });
          return { status: response.status, data: await response.json() };
        }, api + path);
        const fromApi = await direct(path, { headers });
        assert.equal(fromSite.status, status);
        assert.equal(fromApi.status, status);
        const data = await fromApi.json();
        assert.deepEqual(fromSite.data, data);
        return data;
      };
      const link = page.locator(`main a[href="/me/events/${event}"]`);
      await link.waitFor();
      const data = await compare("/me/events", 200);
      assert.deepEqual(data.events.map(e => e.id), [event]);
      assert.equal(await page.locator('main li a').count(), 1);
      const path = `/me/events/${event}`;
      await link.click();
      await page.getByRole("listitem").filter({ hasText: email }).getByRole("button", { name: "Отменить запись" }).waitFor();
      const detail = await compare(path, 200);
      assert.deepEqual(detail.registrations, [{ id: registration, email }]);
      assert.equal(detail.isParticipant, true);
      assert.equal(await page.getByText(peer.email, { exact: false }).count(), 0);
      const other = `/me/events/${peer.event}`;
      await page.goto(web + other);
      await page.getByText("Мероприятие недоступно.", { exact: true }).waitFor();
      assert.deepEqual(await compare(other, 404), { error: "not_found" });
      await context.close();
      console.log(`Аккаунт ${i + 1}: ${event}, одна действующая запись; чужая карточка: 404.`);
    }
    console.log("Гость: 401 без данных участника.");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
