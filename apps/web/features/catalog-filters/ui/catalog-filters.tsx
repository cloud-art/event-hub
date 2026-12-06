import type { EventItem, PublicLang } from "@/app/events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { CatalogDates } from "./catalog-dates";
import { CatalogSearch } from "./catalog-search";
import { Search } from "lucide-react";

export function CatalogFilters({
  lang,
  langQuery,
  params,
  options,
}: {
  lang: PublicLang;
  langQuery: string;
  params: string;
  options: EventItem[];
}) {
  const en = lang === "en";
  const query = new URLSearchParams(params);
  const city = query.get("city") ?? "";
  const theme = query.get("theme") ?? "";
  const eventDays = [
    ...new Set(
      options.map((event) =>
        new Intl.DateTimeFormat("sv-SE", {
          timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone,
          dateStyle: "short",
        }).format(new Date(event.startsAt)),
      ),
    ),
  ].sort();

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
    return [...items]
      .sort((a, b) => a[1].label.localeCompare(b[1].label, lang))
      .map(([value, { label, russian }]) => (
        <option key={value} value={value} lang={russian ? "ru" : undefined}>
          {label}
          {russian ? " (RU)" : ""}
        </option>
      ));
  }

  return (
    <CatalogSearch
      pendingLabel={en ? "Loading events…" : "Загрузка мероприятий…"}
      id="catalog-filters"
      className="grid grid-cols-[minmax(0,1.8fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] items-end gap-x-3.5 gap-y-2 border-b border-border pb-2.5 max-lg:grid-cols-2 min-[681px]:gap-y-4 min-[681px]:pb-4 [&_label]:text-sm/[1.45] [&_label]:font-[550] [&_label]:text-muted-foreground"
      action="/#catalog-results"
      method="get"
      role="search"
      aria-label={en ? "Event search" : "Поиск мероприятий"}
    >
      <div className="relative col-span-full flex flex-wrap items-center justify-between gap-2 border-b border-border pt-[18px] pb-3 min-[681px]:items-baseline min-[681px]:pt-8 min-[681px]:pb-5">
        <h1 className="m-0 font-serif text-[1.875rem]/[1.12] font-medium max-[680px]:max-w-[12ch] min-[681px]:text-[3.625rem]/[1.04]">
          {en ? "Event schedule" : "Расписание встреч"}
        </h1>
        <CatalogDates
          key={params}
          lang={lang}
          from={query.get("from") ?? ""}
          to={query.get("to") ?? ""}
          eventDays={eventDays}
        />
      </div>
      {langQuery && <input type="hidden" name="lang" value={lang} />}
      <div className="grid min-w-0 gap-1 max-md:col-span-full max-[680px]:mt-0.5">
        <label htmlFor="catalog-query">{en ? "Search" : "Поиск"}</label>
        <div className="relative">
          <Input
            id="catalog-query"
            className="ps-2.5 pe-12"
            type="search"
            name="q"
            placeholder={en ? "Title or description" : "Название или описание"}
            defaultValue={query.get("q") ?? ""}
          />
          <Button
            className="absolute end-0 top-0 size-11 p-0"
            variant="ghost"
            type="submit"
            title={en ? "Search" : "Найти"}
            aria-label={en ? "Search" : "Найти"}
          >
            <Search aria-hidden="true" size={18} />
          </Button>
        </div>
      </div>
      <label className="grid min-w-0 gap-1">
        {en ? "City" : "Город"}
        <NativeSelect className="p-2 text-base" name="city" defaultValue={city}>
          <option value="">{en ? "All cities" : "Все города"}</option>
          <option value="online">{en ? "Online" : "Онлайн"}</option>
          {filterOptions("city", city)}
        </NativeSelect>
      </label>
      <details className="peer hidden max-md:block">
        <summary
          className="grid min-h-11 cursor-pointer place-items-center rounded-lg border border-input bg-card px-2 text-center font-semibold"
          aria-controls="catalog-extra-filters"
        >
          {en ? "Filters" : "Фильтры"}
        </summary>
      </details>
      <div id="catalog-extra-filters" className="contents max-md:hidden max-md:peer-open:contents">
        {en ? (
          <label className="grid min-w-0 gap-1">
            Theme
            <NativeSelect className="p-2" name="theme" defaultValue={theme}>
              <option value="">All themes</option>
              {filterOptions("theme", theme)}
            </NativeSelect>
          </label>
        ) : (
          <>
            <label className="grid min-w-0 gap-1">
              Тема
              <Input className="p-2" name="theme" list="catalog-themes" defaultValue={theme} />
            </label>
            <datalist id="catalog-themes">{filterOptions("theme", theme)}</datalist>
          </>
        )}
        <label className="flex min-h-11 min-w-0 flex-wrap items-center gap-2">
          <input
            className="size-[18px] accent-primary"
            type="checkbox"
            name="seats"
            value="1"
            defaultChecked={query.has("seats")}
          />
          {en ? "Seats available in the hall" : "Есть места в зале"}
        </label>
      </div>
      <input type="hidden" name="sort" value="start" />
      {Array.from(query.keys()).some((key) => key !== "sort") && (
        <a className="col-span-full w-fit" href={`/${langQuery}#catalog-query`}>
          {en ? "Reset filters" : "Сбросить фильтры"}
        </a>
      )}
    </CatalogSearch>
  );
}
