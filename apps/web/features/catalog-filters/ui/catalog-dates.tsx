"use client";

import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { labelDayButton } from "react-day-picker";
import { enGB, ru } from "react-day-picker/locale";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

function dayKey(day: Date) {
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((part, i) => String(part).padStart(i ? 2 : 4, "0"))
    .join("-");
}

function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T12:00:00`);
  return dayKey(date) === value ? date : undefined;
}

export function CatalogDates({
  lang,
  from,
  to,
  eventDays,
}: {
  lang: "ru" | "en";
  from: string;
  to: string;
  eventDays: string[];
}) {
  const en = lang === "en";
  const locale = en ? enGB : ru;
  const all = en ? "All dates" : "Все даты";
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [open, setOpen] = useState<boolean | null>(null);
  const [container, setContainer] = useState<HTMLElement>();
  const [pickingEnd, setPickingEnd] = useState(false);
  const [mode, setMode] = useState<"days" | "months" | "years">("days");
  const [view, setView] = useState(
    () => parseDay(from) ?? parseDay(to) ?? parseDay(eventDays[0] ?? "") ?? new Date(),
  );
  const y = view.getFullYear();
  const decade = Math.floor(y / 10) * 10;
  function changeOpen(next: boolean) {
    setOpen(next);
    setPickingEnd(false);
  }
  const triggerClass =
    "flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[12px] border border-input bg-card px-4 py-2 font-semibold leading-[1.25]";
  const caption = (
    <>
      {[...new Set([start, end].filter(Boolean))].join(" – ") || all}
      <ChevronDown aria-hidden="true" size={13} strokeWidth={3} className="shrink-0 text-primary" />
    </>
  );
  const bounds = (
    <div className="grid gap-2 sm:grid-cols-2">
      {(["from", "to"] as const).map((name) => {
        const first = name === "from";
        return (
          <label key={name}>
            {first ? (en ? "Date from" : "Дата с") : en ? "Date to" : "Дата по"}
            <Input
              type="date"
              name={open === null ? name : undefined}
              value={first ? start : end}
              onChange={(event) => {
                setPickingEnd(false);
                (first ? setStart : setEnd)(event.target.value);
                const date = parseDay(event.target.value);
                if (date) setView(date);
              }}
            />
          </label>
        );
      })}
    </div>
  );
  if (open === null)
    return (
      <div
        id="catalog-dates"
        className="w-full max-w-80"
        ref={(node) => {
          if (!node) return;
          const theme = node
            .closest("form")
            ?.parentElement?.closest<HTMLElement>("[data-eventhub-theme]");
          if (theme && !theme.contains(document.body)) setContainer(theme);
          const startValue = node.querySelector<HTMLInputElement>("[name=from]")!.value;
          const endValue = node.querySelector<HTMLInputElement>("[name=to]")!.value;
          setStart(startValue);
          setEnd(endValue);
          const month = parseDay(startValue) ?? parseDay(endValue);
          if (month) setView(month);
          setOpen(CSS.supports("selector(:popover-open)") && !!node.querySelector(":popover-open"));
        }}
      >
        <button type="button" popoverTarget="catalog-dates-panel" className={triggerClass}>
          {caption}
        </button>
        <div
          id="catalog-dates-panel"
          popover="auto"
          data-slot="popup-fallback"
          className="catalog-calendar w-80 max-w-[95vw] rounded-[16px] border border-border bg-card p-3"
        >
          {bounds}
        </div>
      </div>
    );
  const first = parseDay(start);
  const last = parseDay(end);
  return (
    <div id="catalog-dates" className="w-full max-w-80">
      <input type="hidden" name="from" value={start} />
      <input type="hidden" name="to" value={end} />
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger className={triggerClass}>{caption}</PopoverTrigger>
        <PopoverContent
          align="end"
          container={container}
          aria-label={en ? "Dates" : "Даты"}
          className="catalog-calendar w-[var(--anchor-width)] max-w-[min(20rem,var(--available-width))] max-h-[min(72dvh,var(--available-height))] rounded-[16px] p-3"
        >
          <div className="grid grid-cols-3">
            {(["days", "months", "years"] as const).map((value, i) => (
              <Button
                unstyled
                type="button"
                key={value}
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  setPickingEnd(false);
                }}
              >
                {(en ? ["Dates", "Month", "Year"] : ["Даты", "Месяц", "Год"])[i]}
              </Button>
            ))}
          </div>
          {mode === "days" ? (
            <Calendar
              mode="range"
              required
              resetOnSelect
              month={view}
              onMonthChange={setView}
              startMonth={new Date(1000, 0)}
              endMonth={new Date(9999, 11)}
              locale={locale}
              labels={{
                labelDayButton: (date, modifiers, options, lib) => {
                  const localized = locale.labels?.labelDayButton;
                  const label = (typeof localized === "function" ? localized : labelDayButton)(
                    date,
                    modifiers,
                    options,
                    lib,
                  );
                  return modifiers.event
                    ? `${label}, ${en ? "events" : "есть мероприятия"}`
                    : label;
                },
              }}
              weekStartsOn={1}
              selected={
                first || last
                  ? { from: first ?? last, to: pickingEnd ? undefined : (last ?? first) }
                  : undefined
              }
              onSelect={(range) => {
                if (!range.from) return;
                setStart(dayKey(range.from));
                setEnd(dayKey(range.to ?? range.from));
                if (range.to) changeOpen(false);
                else setPickingEnd(true);
              }}
              modifiers={{ event: (date) => eventDays.includes(dayKey(date)) }}
              modifiersClassNames={{ event: "font-bold underline" }}
            />
          ) : (
            <>
              <div className="my-2 flex items-center justify-between">
                {[-1, 1].map((step) => {
                  const year = y + step * (mode === "months" ? 1 : 10);
                  return (
                    <Button
                      unstyled
                      key={step}
                      type="button"
                      className={step > 0 ? "order-2" : ""}
                      disabled={year < 1000 || year > 9999}
                      aria-label={step < 0 ? (en ? "Previous" : "Назад") : en ? "Next" : "Вперёд"}
                      onClick={() => setView(new Date(year, view.getMonth(), 1))}
                    >
                      {step < 0 ? <ChevronLeft /> : <ChevronRight />}
                    </Button>
                  );
                })}
                <strong className="order-1" aria-live="polite">
                  {mode === "months" ? y : `${decade} – ${decade + 9}`}
                </strong>
              </div>
              <div className="grid grid-cols-3">
                {Array.from({ length: 12 }, (_, i) => {
                  const month = mode === "months";
                  const year = month ? y : decade + i - 1;
                  const date = new Date(year, month ? i : 0, 1);
                  const a = dayKey(date);
                  const b = dayKey(new Date(year, month ? i + 1 : 12, 0));
                  return (
                    <Button
                      unstyled
                      type="button"
                      key={a}
                      disabled={year < 1000 || year > 9999}
                      aria-pressed={!!start && a >= start && b <= end}
                      onClick={() => {
                        setStart(a);
                        setEnd(b);
                        changeOpen(false);
                      }}
                    >
                      {month ? date.toLocaleDateString(lang, { month: "short" }) : year}
                    </Button>
                  );
                })}
              </div>
            </>
          )}
          <Button
            unstyled
            type="button"
            className="mt-2"
            onClick={() => {
              setStart("");
              setEnd("");
              changeOpen(false);
            }}
          >
            {all}
          </Button>
          {bounds}
        </PopoverContent>
      </Popover>
    </div>
  );
}
