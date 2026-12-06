const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node_modules/playwright-core");

const url = new URL("/posters", process.env.CONSUMER_URL || "http://127.0.0.1:3199").href;

async function centered(page, name, index, nativeScroll = false) {
  const region = page.getByRole("region", { name });
  const deadline = Date.now() + 5000;
  let position;
  // При отключённом JavaScript опрашиваем геометрию извне, не через requestAnimationFrame страницы.
  do {
    position = await region.evaluate((region, i) => {
      const link = region.querySelectorAll("a")[i].getBoundingClientRect();
      const bounds = region.getBoundingClientRect();
      return {
        scroll: region.scrollLeft,
        width: link.width,
        offset: (link.left + link.right - bounds.left - bounds.right) / 2,
      };
    }, index);
    if (
      (!nativeScroll || position.scroll > 0) &&
      position.width > 0 &&
      Math.abs(position.offset) <= 1
    )
      return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail(`${name}, слайд ${index}: ${JSON.stringify(position)}`);
}

async function swipe(page, from, to, y) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: from, y }],
    });
    for (let i = 1; i <= 12; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: from + ((to - from) * i) / 12, y }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await session.detach();
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    await page.goto(url);
    const pair = page.getByRole("region", { name: "Две афиши" });
    const single = page.getByRole("region", { name: "Одна афиша" });
    const links = pair.getByRole("link");
    await page.locator("section[data-ready]").waitFor();
    assert.equal(await links.count(), 2);
    assert.equal(await single.getByRole("link").count(), 1);
    await centered(page, "Одна афиша", 0);
    await centered(page, "Две афиши", 0);

    await links.first().focus();
    await page.keyboard.press("ArrowRight");
    await centered(page, "Две афиши", 1);
    assert.ok(await links.nth(1).evaluate((a) => a === document.activeElement));
    await page.keyboard.press("ArrowLeft");
    await centered(page, "Две афиши", 0);

    const box = await pair.boundingBox();
    const y = box.y + box.height / 2;
    const left = box.x + box.width * 0.2;
    const right = box.x + box.width * 0.8;
    await page.mouse.move(right, y);
    await page.mouse.down();
    await page.mouse.move(left, y, { steps: 12 });
    await page.mouse.up();
    await centered(page, "Две афиши", 1);
    assert.equal(page.url(), url);

    await swipe(page, left, right, y);
    await centered(page, "Две афиши", 0);
    assert.equal(page.url(), url);
    await links.first().click();
    await page.waitForURL(`${url}?event=0`);
    await page.close();

    const raw = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await raw.goto(url);
    const rawPair = raw.getByRole("region", { name: "Две афиши" });
    const rawLinks = rawPair.getByRole("link");
    assert.deepEqual(
      await rawLinks.evaluateAll((items) => items.map((a) => a.getAttribute("href"))),
      ["?event=0", "?event=1"],
    );
    await rawPair.scrollIntoViewIfNeeded();
    const gesture = await rawPair.evaluate((region) => {
      const rect = region.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const right = Math.min(innerWidth, rect.right);
      const from = left + (right - left) * 0.9;
      const to = left + (right - left) * 0.1;
      const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
      const hit = document.elementFromPoint(from, y);
      const actions = [];
      for (let el = hit; el; el = el.parentElement) {
        actions.push([el.tagName, getComputedStyle(el).touchAction]);
        if (el === region) break;
      }
      return {
        from,
        to,
        y,
        actions,
        viewport: document.querySelector('meta[name="viewport"]')?.content,
        viewportWidth: visualViewport.width,
        target: hit?.closest("a")?.getAttribute("href"),
        ready: region.hasAttribute("data-ready"),
        width: region.clientWidth,
        scrollWidth: region.scrollWidth,
        overflow: getComputedStyle(region).overflowX,
        snap: getComputedStyle(region).scrollSnapType,
      };
    });
    const details = JSON.stringify(gesture);
    assert.match(gesture.viewport ?? "", /width=device-width/, details);
    assert.equal(gesture.viewportWidth, 390, details);
    assert.equal(gesture.target, "?event=0", details);
    assert.equal(gesture.ready, false, details);
    assert.ok(gesture.scrollWidth > gesture.width && gesture.width > 0, details);
    assert.equal(gesture.overflow, "auto", details);
    assert.equal(gesture.snap, "x mandatory", details);
    assert.ok(
      gesture.actions.every(([, action]) => /^(auto|manipulation)$|\bpan-x\b/.test(action)),
      details,
    );
    await centered(raw, "Две афиши", 0);
    await swipe(raw, gesture.from, gesture.to, gesture.y);
    await centered(raw, "Две афиши", 1, true);
    await rawLinks.nth(1).tap();
    await raw.waitForURL(`${url}?event=1`);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
