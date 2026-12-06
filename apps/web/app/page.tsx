import { EventPosters, EventSchedule, PosterMessage } from "../features/event-poster";
import { CatalogFilters } from "../features/catalog-filters";
import { catalog, publicLang } from "./events";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = await searchParams;
  const lang = publicLang(search.lang);
  const en = lang === "en";
  const langQuery = en || search.lang === "ru" ? `?lang=${lang}` : "";
  const params = new URLSearchParams();
  for (const key of ["q", "city", "from", "to", "theme", "seats"]) {
    const value = search[key];
    if (typeof value === "string" && value && (key !== "seats" || value === "1"))
      params.set(key, value);
  }
  const filtered = params.size > 0;
  params.set("sort", "start");
  const results = catalog(
    { ...Object.fromEntries(params), seats: params.has("seats") ? "1" : undefined, sort: "start" },
    lang,
  );
  // Варианты фильтров не должны зависеть от того, есть ли совпадения в текущей подборке.
  const [events, all] = await Promise.all([results, filtered ? catalog(undefined, lang) : results]);
  const selection = new URLSearchParams(params);
  if (langQuery) selection.set("lang", lang);
  return (
    <main className="mt-3 min-[681px]:mt-4">
      {!!events?.length && (
        <EventPosters
          events={events}
          lang={lang}
          langQuery={filtered ? `?${selection}` : langQuery}
        />
      )}
      <CatalogFilters
        lang={lang}
        langQuery={langQuery}
        params={params.toString()}
        options={all ?? events ?? []}
      />
      <section
        id="catalog-results"
        tabIndex={-1}
        aria-label={en ? "Search results" : "Результаты поиска"}
      >
        {events?.length ? (
          <EventSchedule
            events={events}
            lang={lang}
            citySelected={params.has("city")}
            langQuery={filtered ? `?${selection}` : langQuery}
          />
        ) : (
          <PosterMessage
            state={events === null ? "error" : filtered ? "noMatches" : "unpublished"}
            lang={lang}
          />
        )}
      </section>
    </main>
  );
}
