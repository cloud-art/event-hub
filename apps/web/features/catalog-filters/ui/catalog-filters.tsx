import type { EventItem, PublicLang } from "@/app/events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

export function CatalogFilters({ lang, langQuery, params, options }: {
  lang: PublicLang;
  langQuery: string;
  params: string;
  options: EventItem[];
}) {
  const en = lang === "en";
  const query = new URLSearchParams(params);
  const city = query.get("city") ?? "";
  const theme = query.get("theme") ?? "";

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
    return [...items].sort((a, b) => a[1].label.localeCompare(b[1].label, lang)).map(([value, { label, russian }]) =>
      <option key={value} value={value} lang={russian ? "ru" : undefined}>{label}{russian ? " (RU)" : ""}</option>);
  }

  return <>
    <details className="hidden [@media(max-width:47.99rem)]:mb-3 [@media(max-width:47.99rem)]:block [@media(max-width:47.99rem)]:[&:not([open])+form]:hidden">
      <summary className="[@media(max-width:47.99rem)]:min-h-11 [@media(max-width:47.99rem)]:w-fit [@media(max-width:47.99rem)]:cursor-pointer [@media(max-width:47.99rem)]:py-2.5 [@media(max-width:47.99rem)]:font-semibold" aria-controls="catalog-filters">{en ? "Filters" : "Фильтры"}</summary>
    </details>
    <form id="catalog-filters" className="mb-8 grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-4 gap-y-3" action="/" method="get" role="search" aria-label={en ? "Event search" : "Поиск мероприятий"}>
      {langQuery && <input type="hidden" name="lang" value={lang} />}
      <label className="grid min-w-0 gap-1">{en ? "Search by title or description" : "Поиск по названию и описанию"}
        <Input className="p-2" type="search" name="q" defaultValue={query.get("q") ?? ""} />
      </label>
      <label className="grid min-w-0 gap-1">{en ? "City" : "Город"}
        <NativeSelect className="p-2" name="city" defaultValue={city}>
          <option value="">{en ? "All cities" : "Все города"}</option>
          <option value="online">{en ? "Online" : "Онлайн"}</option>
          {filterOptions("city", city)}
        </NativeSelect>
      </label>
      {en ? <label className="grid min-w-0 gap-1">Theme
        <NativeSelect className="p-2" name="theme" defaultValue={theme}>
          <option value="">All themes</option>{filterOptions("theme", theme)}
        </NativeSelect>
      </label> : <>
        <label className="grid min-w-0 gap-1">Тема<Input className="p-2" name="theme" list="catalog-themes" defaultValue={theme} /></label>
        <datalist id="catalog-themes">{filterOptions("theme", theme)}</datalist>
      </>}
      <label className="grid min-w-0 gap-1">{en ? "Date from" : "Дата с"}<Input className="p-2" type="date" name="from" defaultValue={query.get("from") ?? ""} /></label>
      <label className="grid min-w-0 gap-1">{en ? "Date to" : "Дата по"}<Input className="p-2" type="date" name="to" defaultValue={query.get("to") ?? ""} /></label>
      <label className="flex min-w-0 flex-wrap items-center gap-[.6rem]"><input type="checkbox" name="seats" value="1" defaultChecked={query.has("seats")} />{en ? "Seats available in the hall" : "Есть места в зале"}</label>
      <input type="hidden" name="sort" value="start" />
      <div className="col-span-full flex flex-wrap items-center gap-4">
        <Button className="cursor-pointer px-5 py-2 hover:bg-primary" type="submit">{en ? "Search" : "Найти"}</Button>
        <a href={`/${langQuery}`}>{en ? "Reset filters" : "Сбросить фильтры"}</a>
      </div>
    </form>
  </>;
}
