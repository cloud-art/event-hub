import { NuqsAdapter } from "nuqs/adapters/next/app";
import { CatalogSelection } from "../features/catalog-filters/ui/catalog-selection";
import { catalogQuery, readCatalogFilters } from "../features/catalog-filters/query";
import { catalog, publicLang } from "./events";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = await searchParams;
  const lang = publicLang(search.lang);
  const langQuery = search.lang === "en" || search.lang === "ru" ? `?lang=${lang}` : "";
  const filters = readCatalogFilters(search);
  const selection = catalogQuery(filters);
  const results = catalog(Object.fromEntries(new URLSearchParams(selection)), lang);
  const [events, all] = await Promise.all([
    results,
    selection ? catalog(undefined, lang) : results,
  ]);
  return (
    <NuqsAdapter defaultOptions={{ shallow: true, scroll: false }}>
      <CatalogSelection
        lang={lang}
        langQuery={langQuery}
        initialQuery={selection}
        initialEvents={events}
        options={all ?? events ?? []}
      />
    </NuqsAdapter>
  );
}
