const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = new URL(process.env.WEB_URL).origin;
  const api = new URL(process.env.ACCOUNT_API_ORIGIN).origin;
  const token = "b".repeat(64);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    for (const [origin, lang, returnTo, expected] of [
      [api, "", "", "/"],
      [api, "en", "/me/events?lang=en#history", "/me/events?lang=en#history"],
      [web, "en", "https://outside.invalid/", "/?lang=en"],
    ]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      let posts = 0;
      const leaks = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (
          (url.pathname + url.search + JSON.stringify(request.headers())).includes(token) ||
          (request.postData()?.includes(token) && url.href !== `${web}/api/accounts/confirm-email`)
        )
          leaks.push(url.pathname);
      });
      await page.route(`${web}/api/accounts/confirm-email`, (route) => {
        posts++;
        assert.equal(route.request().method(), "POST");
        assert.deepEqual(route.request().postDataJSON(), { token });
        return route.fulfill({ status: 204 });
      });
      const query = lang ? `?${new URLSearchParams({ lang, returnTo })}` : "";
      await page.goto(`${origin}/confirm-email${query}#${token}`);
      const button = page.getByRole("button", {
        name: lang ? "Verify email" : "Подтвердить email",
      });
      await page.waitForFunction(() => location.hash === "");
      assert.equal(new URL(page.url()).origin, web);
      assert.equal(posts, 0);
      await button.click();
      await page
        .getByText(lang ? "Email verified." : "Email подтверждён.", {
          exact: true,
        })
        .waitFor();
      const login = page.locator('main a[href^="/login?"]').last();
      assert.equal(
        new URL(await login.getAttribute("href"), web).searchParams.get("returnTo"),
        expected,
      );
      assert.equal(posts, 1);
      assert.deepEqual(leaks, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
