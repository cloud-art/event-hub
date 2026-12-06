const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const web = new URL(process.env.WEB_URL).origin;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    for (const revoked of [true, false]) {
      const page = await browser.newPage();
      await page.addInitScript(require.resolve("./without-popover-selector.cjs"));
      page.setDefaultTimeout(7500);
      const destination = "/me/events/example?lang=en&from=mail#history";
      const query = new URLSearchParams({ lang: "en", returnTo: destination });
      const token = "e".repeat(64);
      let reads = 0;
      let changed = false;
      // Переход Pages Router получает тот же снимок props, что и при серверном рендеринге.
      await page.route("**/_next/data/**/recover.json?**", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        Object.assign(data.pageProps, {
          headerSession: "unknown",
          apiOrigin: web,
          paths: { reset: "/review-reset", request: "/review-request" },
        });
        await route.fulfill({ json: data });
      });
      await page.route(`${web}/api/v1/me/navigation`, (route) => {
        reads++;
        return route.fulfill(
          changed && revoked
            ? { status: 401 }
            : {
                json: { organizer: false, identity: { email: "member@example.test" } },
              },
        );
      });
      await page.route(`${web}/api/v1/review-reset`, (route) => {
        assert.deepEqual(route.request().postDataJSON(), { token, password: "example-password" });
        changed = true;
        return route.fulfill({ status: 204 });
      });
      await page.goto(`${web}/login?${query}`);
      await page.waitForFunction(() => window.next?.router?.isReady);
      reads = 0;
      await page.evaluate(
        (path) => window.next.router.push(path),
        `/recover?${query}&step=reset#token=${token}`,
      );
      const header = page.locator("header");
      const profile = header.getByRole("button", { name: "member@example.test" });
      await profile.waitFor();
      await profile.press("Enter");
      await header.page().getByRole("dialog", { name: "Profile" }).waitFor();
      await page.keyboard.press("Escape");
      assert.equal(reads, 1);
      await page.getByLabel("New password").fill("example-password");
      const reread = page.waitForResponse(`${web}/api/v1/me/navigation`);
      await page.getByRole("button", { name: "Change password" }).click();
      await reread;
      await page.getByText("Your password has been changed.").waitFor();
      if (revoked) {
        const href = await header.getByRole("link", { name: "Sign in" }).getAttribute("href");
        assert.equal(new URL(href, web).searchParams.get("returnTo"), destination);
        assert.ok(!href.includes(token));
      } else {
        await profile.waitFor();
      }
      assert.equal(reads, 2);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
