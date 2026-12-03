import Link from "next/link";
import { catalog, publicLang, startTime, type EventItem } from "./events";

export default async function Home({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = await searchParams;
  const lang = publicLang(search.lang);
  const en = lang === "en";
  const langQuery = en || search.lang === "ru" ? `?lang=${lang}` : "";
  const params = new URLSearchParams();
  for (const key of ["q", "city", "from", "to", "theme", "seats"]) {
    const value = search[key];
    if (typeof value === "string" && value && (key !== "seats" || value === "1")) params.set(key, value);
  }
  const filtered = params.size > 0;
  params.set("sort", "start");
  const results = catalog(params, lang);
  // Варианты фильтров не должны зависеть от того, есть ли совпадения в текущей подборке.
  const [events, all] = await Promise.all([results, filtered ? catalog(undefined, lang) : results]);
  const options = all ?? events ?? [];
  const city = params.get("city") ?? "";
  const theme = params.get("theme") ?? "";
  function filterOptions(field: "city" | "theme", selected: string) {
    const items = new Map<string, { label: string; russian: boolean }>();
    for (const event of options) {
      const value = event.filterValues?.[field] ?? event[field];
      const label = event[field];
      if (!value || !label || (field === "city" && ["online", "Онлайн"].includes(value))) continue;
      const russian = en && !!event.fallbackFields?.includes(field);
      if (!items.has(value) || items.get(value)?.russian) items.set(value, { label, russian });
    }
    if (selected && !items.has(selected) && !(field === "city" && selected === "online")) {
      items.set(selected, { label: selected, russian: false });
    }
    return [...items].sort((a,b) => a[1].label.localeCompare(b[1].label, lang)).map(([value, { label, russian }]) =>
      <option key={value} value={value} lang={russian ? "ru" : undefined}>{label}{russian ? " (RU)" : ""}</option>);
  }
  function content(event: EventItem, field: "title" | "city" | "venue") {
    return en && event.fallbackFields?.includes(field)
      ? <><bdi lang="ru">{event[field]}</bdi> <small>(Russian)</small></> : event[field];
  }
  const alternate = new URLSearchParams(params);
  alternate.set("lang", en ? "ru" : "en");
  return <main><nav aria-label={en ? "Language" : "Язык"}><a href={`/?${alternate}`} lang={en ? "ru" : "en"} hrefLang={en ? "ru" : "en"}>{en ? "Русский" : "English"}</a></nav>
    <h1>{en ? "Events" : "Мероприятия"}</h1>
    <form className="catalog-filters" action="/" method="get" role="search" aria-label={en ? "Event search" : "Поиск мероприятий"}>
      {langQuery && <input type="hidden" name="lang" value={lang} />}
      <label>{en ? "Search by title or description" : "Поиск по названию и описанию"}<input type="search" name="q" defaultValue={params.get("q") ?? ""} /></label>
      <label>{en ? "City" : "Город"}<select name="city" defaultValue={city}>
        <option value="">{en ? "All cities" : "Все города"}</option><option value="online">{en ? "Online" : "Онлайн"}</option>
        {filterOptions("city", city)}
      </select></label>
      {en ? <label>Theme<select name="theme" defaultValue={theme}>
        <option value="">All themes</option>{filterOptions("theme", theme)}
      </select></label> : <>
        <label>Тема<input name="theme" list="catalog-themes" defaultValue={theme} /></label>
        <datalist id="catalog-themes">{filterOptions("theme", theme)}</datalist>
      </>}
      <label>{en ? "Date from" : "Дата с"}<input type="date" name="from" defaultValue={params.get("from") ?? ""} /></label>
      <label>{en ? "Date to" : "Дата по"}<input type="date" name="to" defaultValue={params.get("to") ?? ""} /></label>
      <label className="catalog-seats"><input type="checkbox" name="seats" value="1" defaultChecked={params.has("seats")} />{en ? "Seats available in the hall" : "Есть места в зале"}</label>
      <input type="hidden" name="sort" value="start" />
      <div><button type="submit">{en ? "Search" : "Найти"}</button><a href={`/${langQuery}`}>{en ? "Reset filters" : "Сбросить фильтры"}</a></div>
    </form>
    {events === null ? <p role="alert">{en ? "Could not load events." : "Не удалось загрузить мероприятия."}</p> :
      events.length === 0 ? <p role="status">{filtered ? (en ? "No events match these filters." : "По заданным условиям ничего не найдено.")
        : (en ? "No published events yet." : "Пока нет опубликованных мероприятий.")}</p> :
        <ul className="catalog">{events.map(event =>
          <li key={event.id}>
            <div><time dateTime={event.startsAt}>{startTime(event, lang)}</time><span>{event.format === "online" ? (en ? "Moscow time" : "Московское время") : content(event, "city")}</span></div>
            <section><h2><Link href={`/events/${event.id}${langQuery}`}>{content(event, "title")}</Link></h2>
              <p>{content(event, "city")} · {content(event, "venue")}</p></section>
          </li>)}</ul>}
  </main>;
}
