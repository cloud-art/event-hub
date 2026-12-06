const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const url = `${process.env.ACCOUNT_API_ORIGIN}/api/v1/me/events`;
    let rows = [
      { id: "first", email: "one@example.invalid" },
      { id: "second", email: "two@example.invalid" },
    ];
    const deleted = [];
    let result = 409;
    let refreshGate;
    await page.route(`${url}/**`, async (route) => {
      const headers = {
        "access-control-allow-origin": process.env.WEB_URL,
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "GET, DELETE, OPTIONS",
      };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (route.request().method() === "DELETE") {
        const id = route.request().url().split("/").pop();
        deleted.push(id);
        if (result === 0) return route.abort();
        if (result === 409) {
          rows = rows.map((row) => (row.id === id ? { ...row, canCancel: false } : row));
          return route.fulfill({ status: 409, headers, json: { error: "cancellation_closed" } });
        }
        if (result !== 204) return route.fulfill({ status: result, headers });
        rows = rows.filter((row) => row.id !== id);
        return route.fulfill({ status: 204, headers });
      }
      if (refreshGate) await refreshGate;
      if (!rows.length)
        return route.fulfill({ status: 404, headers, json: { error: "not_found" } });
      await route.fulfill({
        headers,
        json: {
          title: "Встреча",
          id: "lesson",
          startsAt: "2100-01-01T12:00:00Z",
          timezone: "Europe/Moscow",
          program: [],
          speakers: [],
          registrations: rows,
          streamUrl: rows.some((row) => row.id === "first")
            ? "https://example.invalid/live"
            : undefined,
        },
      });
    });
    await page.goto(`${process.env.WEB_URL}/me/events/lesson`);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const select = (email) =>
      page
        .getByRole("listitem")
        .filter({ hasText: email })
        .getByRole("button", { name: "Отменить запись" })
        .click();
    await select(rows[0].email);
    await button("Оставить запись").click();
    assert.deepEqual(deleted, []);
    await select(rows[0].email);
    let releaseRefresh;
    refreshGate = new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    const deadlineNotice = page.getByText("Срок отмены записи истёк.");
    try {
      await Promise.all([
        page.waitForRequest((req) => req.method() === "GET" && req.url() === `${url}/lesson`),
        button("Подтвердить отмену").click(),
      ]);
      await deadlineNotice.waitFor();
      await page.getByRole("region", { name: "Данные мероприятия" }).waitFor();
      assert.equal(await button("Отменить запись").count(), 0);
      assert.equal(await button("Подтвердить отмену").count(), 0);
      assert.deepEqual(deleted, ["first"]);
    } finally {
      releaseRefresh();
      refreshGate = undefined;
    }
    const closedRow = page.getByRole("listitem").filter({ hasText: rows[0].email });
    await closedRow.waitFor();
    assert.equal(await closedRow.getByRole("button").count(), 0);
    assert.ok(await deadlineNotice.isVisible());
    rows[0].canCancel = true;
    await page.reload();
    result = 0;
    await select(rows[0].email);
    await button("Подтвердить отмену").click();
    await page.getByText("Не удалось подтвердить отмену. Проверьте список записей.").waitFor();
    result = 204;
    await select(rows[0].email);
    await button("Подтвердить отмену").click();
    await page.getByText("Запись отменена.", { exact: true }).waitFor();
    await page.getByText("two@example.invalid", { exact: true }).waitFor();
    assert.equal(await page.getByText("one@example.invalid").count(), 0);
    assert.equal(await page.getByRole("link", { name: "Перейти к трансляции" }).count(), 0);
    await select(rows[0].email);
    await button("Подтвердить отмену").click();
    await page.getByText("Запись отменена.", { exact: true }).waitFor();
    await page.waitForFunction(
      () =>
        !document.querySelector("main [role=alert]") &&
        !document.body.innerText.includes("Загрузка"),
    );
    assert.deepEqual(deleted, ["first", "first", "first", "second"]);
    assert.equal(await page.getByText("Мероприятие недоступно.").count(), 0);
    const third = "38a175c2-7cf8-41cf-b8dc-ab18853a8e8f";
    rows = [{ id: third, email: "three@example.invalid", canCancel: true }];
    result = 401;
    await page.reload();
    await select(rows[0].email);
    await button("Подтвердить отмену").click();
    await page.waitForURL(
      (u) =>
        u.pathname === "/login" &&
        u.searchParams.get("returnTo") === `/me/events/lesson#cancel=${third}`,
    );
    assert.equal(await page.getByText(rows[0].email).count(), 0);
    const before = deleted.length;
    await page.goto(
      new URL(new URL(page.url()).searchParams.get("returnTo"), process.env.WEB_URL).href,
    );
    await page.getByRole("dialog").getByText(rows[0].email).waitFor();
    assert.equal(deleted.length, before);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(deleted.length, before);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
