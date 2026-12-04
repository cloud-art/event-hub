import { EventPosters, PosterMessage } from "../features/event-poster";
import { CatalogFilters } from "../features/catalog-filters";
import { catalog, publicLang } from "./events";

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
  const results = catalog({ ...Object.fromEntries(params), seats: params.has("seats") ? "1" : undefined, sort: "start" }, lang);
  // Варианты фильтров не должны зависеть от того, есть ли совпадения в текущей подборке.
  const [events, all] = await Promise.all([results, filtered ? catalog(undefined, lang) : results]);
  const alternate = new URLSearchParams(params);
  alternate.set("lang", en ? "ru" : "en");
  const selection = new URLSearchParams(params);
  if (langQuery) selection.set("lang", lang);
  return <main><nav aria-label={en ? "Language" : "Язык"}><a href={`/?${alternate}`} lang={en ? "ru" : "en"} hrefLang={en ? "ru" : "en"}>{en ? "Русский" : "English"}</a></nav>
    <h1 className="font-serif">{en ? "Events" : "Мероприятия"}</h1>
    <CatalogFilters lang={lang} langQuery={langQuery} params={params.toString()} options={all ?? events ?? []} />
    {events?.length ? <EventPosters events={events} lang={lang} langQuery={filtered ? `?${selection}` : langQuery} /> :
      <PosterMessage state={events === null ? "error" : filtered ? "noMatches" : "unpublished"} lang={lang} />}
  </main>;
}
