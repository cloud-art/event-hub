"use client";

import { useState } from "react";
import { useQueryStates } from "nuqs";
import {
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useQuery,
} from "@tanstack/react-query";
import type { EventItem, PublicLang } from "@/app/events";
import { isPublicCatalog } from "../../../lib/public-event";
import { EventPosters, EventSchedule, PosterMessage } from "../../event-poster";
import { catalogFilters, catalogQuery } from "../query";
import { CatalogFilters } from "./catalog-filters";

type Props = {
  lang: PublicLang;
  langQuery: string;
  initialQuery: string;
  initialEvents: EventItem[] | null;
  options: EventItem[];
};

export function CatalogSelection(props: Props) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Selection {...props} />
    </QueryClientProvider>
  );
}

function Selection({ lang, langQuery, initialQuery, initialEvents, options }: Props) {
  const [filters, setFilters] = useQueryStates(catalogFilters, {
    history: "push",
    shallow: true,
    scroll: false,
  });
  const selection = catalogQuery(filters);
  const suffix = catalogQuery(langQuery, filters);
  async function updateFilters(next: Parameters<typeof setFilters>[0]) {
    await setFilters(next);
    if (location.hash === "#catalog-results" || location.hash === "#catalog-query")
      history.replaceState(history.state, "", location.pathname + location.search);
  }
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ["catalog", lang, selection],
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/catalog${suffix}`, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Не удалось загрузить мероприятия");
      const events: unknown = await response.json();
      if (!isPublicCatalog(events)) throw new Error("Некорректный ответ каталога");
      return { events, citySelected: !!filters.city, filtered: !!selection, suffix };
    },
    initialData:
      selection === initialQuery
        ? { events: initialEvents, citySelected: !!filters.city, filtered: !!selection, suffix }
        : undefined,
    placeholderData: keepPreviousData,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return (
    <main className="mt-3 min-[681px]:mt-4">
      {options.length > 0 && <EventPosters events={options} lang={lang} langQuery={suffix} />}
      <CatalogFilters
        lang={lang}
        langQuery={langQuery}
        params={selection.slice(1)}
        options={options}
        apply={(form) => {
          const str = (key: string) => {
            const value = form.get(key);
            return typeof value === "string" ? value.trim() : "";
          };
          const next = {
            q: str("q"),
            city: str("city"),
            theme: str("theme"),
            from: str("from"),
            to: str("to"),
            seats: str("seats") === "1" ? ("1" as const) : null,
          };
          if ((isError || data?.events === null) && catalogQuery(next) === selection)
            void refetch();
          else void updateFilters(next);
          document.getElementById("catalog-results")?.focus({ preventScroll: true });
        }}
        reset={() => {
          void updateFilters(null);
          requestAnimationFrame(() =>
            document.getElementById("catalog-query")?.focus({ preventScroll: true }),
          );
        }}
      />
      <noscript>
        <form hidden id="catalog-reset" action="/" method="get">
          {langQuery && <input type="hidden" name="lang" value={lang} />}
        </form>
      </noscript>
      <section
        id="catalog-results"
        tabIndex={-1}
        aria-busy={isFetching}
        aria-label={lang === "en" ? "Search results" : "Результаты поиска"}
      >
        {!isError && data?.events?.length ? (
          <EventSchedule
            events={data.events}
            lang={lang}
            citySelected={data.citySelected}
            langQuery={data.suffix}
          />
        ) : (
          <PosterMessage
            state={
              isError || data?.events === null
                ? "error"
                : !data && isFetching
                  ? "loading"
                  : data?.filtered
                    ? "noMatches"
                    : "unpublished"
            }
            lang={lang}
          />
        )}
      </section>
    </main>
  );
}
