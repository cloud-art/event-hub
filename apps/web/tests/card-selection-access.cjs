const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = process.env.WEB_URL,
    api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1`;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    p.setDefaultTimeout(10000);
    const headers = {
      "Access-Control-Allow-Origin": web,
      "Access-Control-Allow-Credentials": "true",
    };
    let access = 401,
      seats = null,
      posts = 0,
      closed = false;
    await p.route(`${api}/**`, (route) => {
      const request = route.request();
      if (request.method() === "POST") posts++;
      if (request.url().endsWith("/registration-access"))
        return route.fulfill({
          status: access,
          headers,
          json: access === 200 ? { available: !closed, format: closed ? null : "hybrid" } : {},
        });
      if (closed && request.url().endsWith("/me/events/print-studio"))
        return route.fulfill({ headers, json: { isParticipant: true, isBooker: false } });
      return route.fulfill({ status: 401, headers, json: {} });
    });
    await p.route("**/api/events/print-studio/availability", (route) =>
      route.fulfill({ json: { remaining: seats } }),
    );
    await p.goto(`${web}/?lang=en&q=${encodeURIComponent("оттиска")}&sort=start`);
    const results = p.locator('#catalog-results a[href^="/events/"]');
    const paths = () => results.evaluateAll((links) => links.map((a) => new URL(a.href).pathname));
    const card = p.locator('#catalog-results a[href^="/events/print-studio"]');
    await card.waitFor();
    assert.deepEqual(await paths(), ["/events/print-studio"]);
    await card.click();
    const back = p.getByRole("link", { name: "Back to events" });
    const selection = new URL(await back.getAttribute("href"), web);
    assert.equal(selection.searchParams.get("q"), "оттиска");
    assert.equal(selection.searchParams.get("lang"), "en");
    const signIn = p.locator("main").getByRole("link", { name: "Sign in" });
    await signIn.click();
    assert.equal(await p.locator("html").getAttribute("lang"), "en");
    await p.getByRole("link", { name: "Back", exact: true }).click();
    await p.getByText("The number of available hall seats is unknown.").waitFor();
    seats = 0;
    await p.getByText("Hall: No seats available").waitFor({ timeout: 5000 });
    access = 503;
    await p.reload();
    await p.getByText("Could not check registration availability.").waitFor();
    access = 403;
    await p.getByRole("button", { name: "Check again" }).click();
    await p.getByText("You do not have access to registration.").waitFor();
    assert.equal(await p.getByRole("button", { name: "Register", exact: true }).count(), 0);
    access = 200;
    await p.reload();
    await p.getByRole("button", { name: "Register", exact: true }).click();
    await p.getByRole("button", { name: "Add participant" }).click();
    const rows = p.getByRole("dialog").locator("fieldset");
    for (let i = 0; i < 2; i++) {
      await rows
        .nth(i)
        .getByLabel("Name")
        .fill(`Коллега ${i + 1}`);
      await rows
        .nth(i)
        .getByLabel("Email")
        .fill(i ? "SAME@example.invalid" : "same@example.invalid");
    }
    await p.getByRole("button", { name: "Confirm registration" }).click();
    await p.getByRole("alert").filter({ hasText: "Participant 2" }).waitFor();
    assert.equal(posts, 0);
    await p.keyboard.press("Escape");
    closed = true;
    await p.reload();
    await p.getByText("Hall: No seats available").waitFor();
    assert.equal(await p.getByRole("button", { name: "Register", exact: true }).count(), 0);
    const own = p.getByRole("link", { name: "View my registration" });
    await own.waitFor();
    assert.equal(await own.getAttribute("href"), "/me/events/print-studio?lang=en");
    await back.click();
    await card.waitFor();
    assert.deepEqual(await paths(), ["/events/print-studio"]);
    assert.equal(new URL(p.url()).searchParams.get("q"), "оттиска");
    console.log(
      "Проверены подборка EN, вход и возврат, остаток, повтор чтения допуска и дубликат до отправки.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
