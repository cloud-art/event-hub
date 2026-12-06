const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { parse } = require("next/dist/compiled/node-html-parser");
const { createJiti } = require("jiti");

// В этом процессе роль загрузчика статических картинок Next ограничена адресом файла.
require.extensions[".svg"] = (module, filename) => {
  module.exports = { src: path.basename(filename) };
};
const load = createJiti(__filename, {
  alias: { "@": path.resolve(__dirname, "..") },
  jsx: { runtime: "automatic" },
});
const { default: PublicCard, getServerSideProps } = load("../pages/events/[id].tsx");
const { Times } = load("../features/account-events/ui/account-events.tsx");
const { OrganizerSummary } = load("../features/organizer/ui/organizer-events.tsx");
const render = (component, props) => parse(renderToStaticMarkup(createElement(component, props)));

async function publicView(t, event, lang) {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/availability")) return Response.json({ remaining: 1 });
    assert.equal(new URL(url).pathname, "/api/v1/events/session");
    return Response.json(event);
  });
  process.env.API_BASE_URL = "http://fixture.invalid";
  const { props } = await getServerSideProps({
    params: { id: event.id },
    query: { lang },
    req: { headers: {} },
    res: { setHeader() {} },
    resolvedUrl: `/events/session?lang=${lang}`,
  });
  return render(PublicCard, props);
}

const session = {
  id: "session",
  startsAt: "2027-03-02T00:15:00+10:00",
  timezone: "Asia/Vladivostok",
  title: "Встреча",
  city: "Владивосток",
  venue: "Площадка",
  description: "",
  speakers: [],
  program: [],
};

for (const lang of ["ru", "en"]) {
  const paid = lang === "ru" ? "Стоимость: 125,00\u00a0₽" : "Price: RUB\u00a0125.00";
  for (const [price, expected] of [
    ["125.000", paid],
    ["125.00", paid],
    ["0", lang === "ru" ? "Бесплатно" : "Free"],
    ["125.001", null],
  ]) {
    test(`Публичная карточка: ${lang}, цена ${price}`, async (t) => {
      const dom = await publicView(t, { ...session, format: "online", price }, lang);
      assert.equal(dom.querySelector("main h1").text, session.title);
      const terms = dom.querySelector(
        `[aria-label="${lang === "ru" ? "Условия участия" : "Event terms"}"]`,
      );
      assert.ok(terms);
      assert.deepEqual(
        terms.querySelectorAll("p").map((p) => p.text),
        expected === null ? [] : [expected],
      );
      if (expected === null)
        assert.doesNotMatch(terms.text, /125|₽|RUB|Стоимость|Price|Бесплатно|Free/i);
    });
  }
}

for (const lang of ["ru", "en"])
  for (const format of ["online", "onsite"]) {
    test(`Три представления: ${lang}, ${format}`, async (t) => {
      process.env.TZ = "Asia/Vladivostok";
      const event = { ...session, format };
      const participant = render(Times, { event, lang });
      const organizer = render(OrganizerSummary, {
        selected: { id: event.id, title: event.title, summary: { ...event, occupied: 1 } },
        lang,
      });
      const online = format === "online";
      const day = `${online ? 1 : 2} ${lang === "ru" ? "марта" : "March"} 2027`;
      for (const view of [await publicView(t, event, lang), participant, organizer]) {
        const times = view.querySelectorAll("time");
        assert.equal(times.length, 1);
        assert.equal(times[0].getAttribute("datetime"), event.startsAt);
        assert.ok(times[0].text.includes(day), times[0].text);
        assert.match(times[0].text, online ? /17:15/ : /00:15/);
      }
      assert.match(organizer.querySelector("time").text, online ? /UTC\+3$/ : /UTC\+10$/);
      if (online) {
        assert.match(
          participant.querySelector("p").text,
          lang === "ru"
            ? /Ваше время: 2 марта 2027.*00:15 \(Asia\/Vladivostok\)/
            : /Your time: 2 March 2027.*00:15 \(Asia\/Vladivostok\)/,
        );
      } else assert.equal(participant.querySelector("p"), null);
    });
  }
