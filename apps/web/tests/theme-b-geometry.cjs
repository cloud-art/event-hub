const probes = {
  event: {
    title: [".event-facts h1", "main h1"],
    intro: [".intro", "main h1+p"],
    facts: [".event-facts dl", "main dl"],
    terms: [".terms", "main dl+div"],
    art: [".event-art", "main img"],
    program: [".reading", "#program"],
  },
  catalog: {
    posterTitle: [
      ".poster-banner:not(.archive):not([aria-hidden=true]) strong",
      ".poster-strip a:not([inert])[data-theme='Печать'] strong",
    ],
    posterDate: [
      ".poster-banner:not(.archive):not([aria-hidden=true]) span",
      ".poster-strip a:not([inert])[data-theme='Печать'] span",
    ],
    posterClock: [
      ".poster-banner:not(.archive):not([aria-hidden=true]) small",
      ".poster-strip a:not([inert])[data-theme='Печать'] time",
    ],
    title: [".mast h1", "main h1"],
    picker: [".picker", "#catalog-dates"],
    search: ["[name=q]", "[name=q]"],
    day: [".day", ".catalog section"],
    row: [".entry", ".catalog li"],
    clock: [".clock", ".catalog li time"],
    month: [".date span", ".catalog section h2 time span:nth-of-type(2)"],
    weekday: [".date small", ".catalog section h2 small"],
  },
  organizer: {
    select: ["#meeting", "main [data-slot=select-trigger]"],
    art: [".session img", "main img"],
    search: ["#query", "main [type=search]"],
    count: ["#result", "main p[role=status]"],
    table: ["table", "table"],
    row: ["tbody tr", "tbody tr"],
  },
  account: {
    title: [".mast h1", "main h1"],
    tabs: [".record-views", "main nav"],
    row: [".booking", "main li"],
    art: [".booking img", "main li img"],
    event: [".booking h2", "main li h2"],
    status: [".booking .state", "main li .bg-success"],
  },
  paid: {
    art: [".checkout aside img", "main img"],
    title: ["#heading", "main h1"],
    members: ["#body ul", "main h1+ul"],
    amount: [".amount", "main h1+ul+p"],
    payment: ["[data-action=gateway]", "main a[href^='https://gateway']"],
  },
};

module.exports = async function geometry(browser, page, root, name) {
  if (!probes[name]) return;
  const ref = await browser.newPage({
    viewport: page.viewportSize(),
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    reducedMotion: "reduce",
  });
  try {
    await ref.addInitScript((name) => {
      if (["organizer", "account", "paid"].includes(name)) {
        sessionStorage.setItem("eventhub-demo-guest-login", "yes");
        sessionStorage.setItem(
          "eh-account-email",
          name === "organizer" ? "organizer@example.test" : "guest@example.test",
        );
      }
      if (name === "account") sessionStorage.setItem("eh-prototype-list", "yes");
      if (name === "paid")
        sessionStorage.setItem(
          "eventhub-paid-edition-1",
          JSON.stringify({
            state: "held",
            members: [{ name: "Вы", email: "guest@example.test" }],
            deadline: Date.now() + 900000,
          }),
        );
    }, name);
    await ref.goto(
      `file://${root}/prototypes/themes/b/${name}-edition.html${name === "event" ? "#print-studio" : ""}`,
    );
    if (name === "organizer") {
      await ref.locator("#meeting").selectOption("sample");
      await ref.locator("#cancelled").check();
    }
    const layout = (tab, column) =>
      tab.evaluate(
        ({ probes, column }) =>
          Object.fromEntries(
            Object.entries(probes).map(([name, selectors]) => {
              const { x, y, width, height } = document
                .querySelector(selectors[column])
                .getBoundingClientRect();
              return [name, { x, y, width, height }];
            }),
          ),
        { probes: probes[name], column },
      );
    return { expected: await layout(ref, 0), actual: await layout(page, 1) };
  } finally {
    await ref.close();
  }
};
