const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const web = process.env.WEB_URL;
    const api = `${process.env.ACCOUNT_API_ORIGIN}/api/v1`;
    const self = "booker@example.invalid",
      colleague = "guest@example.invalid";
    let paid, reject, commands;
    await page.route(`${api}/**`, (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      const headers = {
        "Access-Control-Allow-Origin": web,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers": "Content-Type, Idempotency-Key",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      };
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (path.endsWith("/registration-access"))
        return route.fulfill({
          headers,
          json: {
            available: true,
            format: "hybrid",
            ...(paid ? { kind: "paid", price: "12.34" } : {}),
          },
        });
      if (req.method() === "POST") {
        commands.push({ path, ...req.postDataJSON() });
        return route.fulfill({
          headers,
          status: reject ? 409 : paid ? 202 : 200,
          json: reject
            ? { error: "insufficient" }
            : { groupId: "group", status: paid ? "checking" : "confirmed" },
        });
      }
      return route.fulfill({ headers, status: 404, json: {} });
    });
    for (paid of [false, true]) {
      for (const emails of [[self], [self, colleague], [colleague]]) {
        reject = true;
        commands = [];
        await page.goto(`${web}/events/print-studio?lang=en`);
        await page.getByRole("button", { name: "Register", exact: true }).click();
        const dialog = page.getByRole("dialog"),
          add = dialog.getByRole("button", { name: "Add participant" });
        const participants = emails.map((email, i) => ({
          email,
          name: `Member ${i + 1}`,
          mode: i ? "online" : "hall",
        }));
        for (const [i, p] of participants.entries()) {
          if (i) await add.click();
          const row = dialog.locator("fieldset").nth(i);
          await row.getByLabel("Name").fill(p.name);
          await row.getByLabel("Email").fill(p.email);
          await row.getByRole("combobox", { name: "Attendance" }).click();
          await page
            .getByRole("option", { name: p.mode === "hall" ? "In person" : "Online", exact: true })
            .click();
        }
        if (emails.length === 2) {
          for (let i = 2; i < 10; i++) await add.click();
          assert.ok(await add.isDisabled());
          for (let i = 10; i > 2; i--)
            await dialog
              .getByRole("button", { name: `Remove participant ${i}`, exact: true })
              .click();
        }
        const submit = dialog.locator('button[type="submit"]');
        await submit.click();
        await dialog.getByRole("alert").getByText("No seats available.").waitFor();
        assert.deepEqual(commands, [
          {
            path: `/api/v1/events/print-studio/${paid ? "paid-checkout" : "registrations"}`,
            participants,
          },
        ]);
        reject = false;
        await submit.click();
        const account = "/me/events/print-studio?lang=en";
        if (paid) await page.waitForURL(web + account);
        else {
          await page
            .getByRole("status")
            .filter({ hasText: `Registration confirmed. Participants: ${emails.length}` })
            .waitFor();
          assert.equal(
            await page
              .locator("main")
              .getByRole("link", { name: "My events", exact: true })
              .getAttribute("href"),
            account,
          );
        }
        assert.deepEqual(commands, [commands[0], commands[0]]);
      }
    }
    console.log(
      "Проверены шесть составов и вариантов оплаты, предел десяти строк и сохранение состава после отказа.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
