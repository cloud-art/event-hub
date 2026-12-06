import type { EventItem, PublicLang } from "@/app/events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { CatalogDates } from "./catalog-dates";
import { CatalogTheme } from "./catalog-theme";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function CatalogFilters({
  lang,
  langQuery,
  params,
  options,
  apply,
  reset,
}: {
  lang: PublicLang;
  langQuery: string;
  params: string;
  options: EventItem[];
  apply: (data: FormData) => void;
  reset: () => void;
}) {
  const en = lang === "en";
  const [draft, setDraft] = useState(false);
  const [revision, setRevision] = useState(0);
  const fieldKey = `${revision}:${params}`;
  const formRef = useRef<HTMLFormElement>(null);
  function checkDraft(form: HTMLFormElement) {
    requestAnimationFrame(() => {
      const data = new FormData(form);
      setDraft(["q", "city", "from", "to", "theme", "seats"].some((key) => !!data.get(key)));
    });
  }
  useEffect(() => {
    if (formRef.current) checkDraft(formRef.current);
  }, [fieldKey]);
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
      .map(([value, { label, russian }]) => ({
        value,
        label: label + (russian ? " (RU)" : ""),
        russian,
      }));
  }

  return (
    <form
      ref={formRef}
      onChange={(event) => checkDraft(event.currentTarget)}
      onClick={(event) => checkDraft(event.currentTarget)}
      onSubmit={(event) => {
        event.preventDefault();
        apply(new FormData(event.currentTarget));
      }}
      id="catalog-filters"
      className="grid grid-cols-[minmax(0,1.8fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto_auto] items-end gap-x-3.5 gap-y-2 border-b border-border pb-2.5 max-lg:grid-cols-2 min-[681px]:gap-y-4 min-[681px]:pb-4 [&_label]:text-sm/[1.45] [&_label]:font-[550] [&_label]:text-muted-foreground"
      action="/"
      method="get"
      role="search"
      aria-label={en ? "Event search" : "Поиск мероприятий"}
    >
      <div className="relative col-span-full flex flex-wrap items-center justify-between gap-2 border-b border-border pt-[18px] pb-3 min-[681px]:items-baseline min-[681px]:pt-8 min-[681px]:pb-5">
        <h1 className="m-0 font-serif text-[1.875rem]/[1.12] font-medium max-[680px]:max-w-[12ch] min-[681px]:text-[3.625rem]/[1.04]">
          {en ? "Event schedule" : "Расписание встреч"}
        </h1>
        <CatalogDates
          key={fieldKey}
          lang={lang}
          from={query.get("from") ?? ""}
          to={query.get("to") ?? ""}
          eventDays={eventDays}
        />
      </div>
      {langQuery && <input type="hidden" name="lang" value={lang} />}
      <div className="grid min-w-0 gap-1 max-md:col-span-full max-[680px]:mt-0.5">
        <label htmlFor="catalog-query">{en ? "Search" : "Поиск"}</label>
        <Input
          key={fieldKey}
          id="catalog-query"
          className="px-2.5"
          type="search"
          name="q"
          placeholder={en ? "Title or description" : "Название или описание"}
          defaultValue={query.get("q") ?? ""}
        />
      </div>
      <label className="grid min-w-0 gap-1">
        {en ? "City" : "Город"}
        <NativeSelect key={fieldKey} className="p-2 text-base" name="city" defaultValue={city}>
          <option value="">{en ? "All cities" : "Все города"}</option>
          <option value="online">{en ? "Online" : "Онлайн"}</option>
          {filterOptions("city", city).map(({ value, label, russian }) => (
            <option key={value} value={value} lang={russian ? "ru" : undefined}>
              {label}
            </option>
          ))}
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
        <CatalogTheme
          key={`${lang}:${fieldKey}`}
          en={en}
          selected={theme}
          items={[
            { value: "", label: en ? "All themes" : "Все темы", russian: false },
            ...filterOptions("theme", theme),
          ]}
        />
        <label className="flex min-h-11 min-w-0 flex-wrap items-center gap-2">
          <input
            key={fieldKey}
            className="size-[18px] accent-primary"
            type="checkbox"
            name="seats"
            value="1"
            defaultChecked={query.has("seats")}
          />
          {en ? "Seats available in the hall" : "Есть места в зале"}
        </label>
      </div>
      <Button className="min-h-11 max-lg:col-span-full" type="submit">
        <Search aria-hidden="true" size={18} />
        {en ? "Search" : "Найти"}
      </Button>
      <Button
        type="submit"
        form="catalog-reset"
        variant="ghost"
        disabled={!params && !draft}
        className="col-span-full w-fit"
        onClick={(event) => {
          event.preventDefault();
          setRevision((n) => n + 1);
          setDraft(false);
          reset();
        }}
      >
        {en ? "Reset filters" : "Сбросить фильтры"}
      </Button>
    </form>
  );
}
