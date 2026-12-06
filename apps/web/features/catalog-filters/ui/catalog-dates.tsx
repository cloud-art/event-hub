"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";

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
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const element = panel.current;
      if (element?.open && !event.composedPath().includes(element)) element.open = false;
    }
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, []);
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [anchor, setAnchor] = useState("");
  const [mode, setMode] = useState<"days" | "months" | "years">("days");
  const [view, setView] = useState(
    () =>
      new Date(
        `${([from, to, ...eventDays].find((d) => /^\d{4}-(0[1-9]|1[0-2])-\d\d$/.test(d)) ?? new Date().toISOString()).slice(0, 7)}-01T00:00:00Z`,
      ),
  );
  const y = view.getUTCFullYear(),
    m = view.getUTCMonth();
  const date = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const format = (d: Date, options: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString(en ? "en-GB" : "ru-RU", { ...options, timeZone: "UTC" });
  const decade = Math.floor(y / 10) * 10;
  const count = mode === "days" ? date(y, m + 1, 0).getUTCDate() : 12;
  const all = en ? "All dates" : "Все даты";
  function close() {
    if (!panel.current) return;
    panel.current.open = false;
    panel.current.querySelector("summary")?.focus();
  }
  function select(first: string, last: string) {
    if (mode === "days" && !anchor) {
      setStart(first);
      setEnd(first);
      setAnchor(first);
    } else {
      const bounds = [anchor || first, last].sort();
      setStart(bounds[0]);
      setEnd(bounds[1]);
      setAnchor("");
      close();
    }
  }
  return (
    <details
      id="catalog-dates"
      ref={panel}
      className="relative w-full max-w-80"
      onToggle={(e) => {
        if (!e.currentTarget.open) setAnchor("");
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false;
      }}
    >
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-[12px] border border-input bg-card px-4 py-2 font-semibold leading-[1.25]">
        {[...new Set([start, end].filter(Boolean))].join(" – ") || all}
        <ChevronDown
          aria-hidden="true"
          size={13}
          strokeWidth={3}
          className="shrink-0 text-primary"
        />
      </summary>
      <div className="catalog-calendar [@media(scripting:enabled)]:absolute end-0 z-10 mt-2 w-full max-w-80 rounded-[16px] border border-border bg-card p-3 shadow-lg">
        <div className="calendar-enhanced">
          <div className="grid grid-cols-3">
            {(["days", "months", "years"] as const).map((value, i) => (
              <button
                type="button"
                key={value}
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  setAnchor("");
                }}
              >
                {(en ? ["Dates", "Month", "Year"] : ["Даты", "Месяц", "Год"])[i]}
              </button>
            ))}
          </div>
          <div className="my-2 flex items-center justify-between">
            {[-1, 1].map((step) => {
              const next = date(
                y,
                m + step * (mode === "days" ? 1 : mode === "months" ? 12 : 120),
                1,
              );
              const label = step < 0 ? (en ? "Previous" : "Назад") : en ? "Next" : "Вперёд";
              return (
                <button
                  key={step}
                  type="button"
                  className={step > 0 ? "order-2" : ""}
                  title={label}
                  aria-label={label}
                  disabled={next.getUTCFullYear() < 1000 || next.getUTCFullYear() > 9999}
                  onClick={() => setView(next)}
                >
                  {step < 0 ? <ChevronLeft /> : <ChevronRight />}
                </button>
              );
            })}
            <strong className="order-1" aria-live="polite">
              {mode === "days"
                ? format(view, { month: "long", year: "numeric" })
                : mode === "months"
                  ? y
                  : `${decade} – ${decade + 9}`}
            </strong>
          </div>
          <div className={`grid ${mode === "days" ? "grid-cols-7" : "grid-cols-3"}`}>
            {mode === "days" &&
              Array.from({ length: 7 }, (_, i) => (
                <small className="text-center" key={i}>
                  {format(date(2024, 0, i + 1), { weekday: "short" })}
                </small>
              ))}
            {Array.from({ length: count }, (_, i) => {
              const first =
                mode === "days"
                  ? date(y, m, i + 1)
                  : mode === "months"
                    ? date(y, i, 1)
                    : date(decade + i - 1, 0, 1);
              const last =
                mode === "days"
                  ? first
                  : mode === "months"
                    ? date(y, i + 1, 0)
                    : date(decade + i - 1, 12, 0);
              const a = iso(first),
                b = iso(last);
              return (
                <button
                  type="button"
                  key={a}
                  aria-label={mode === "days" ? format(first, { dateStyle: "long" }) : undefined}
                  style={
                    mode === "days" && i === 0
                      ? { gridColumnStart: ((first.getUTCDay() + 6) % 7) + 1 }
                      : undefined
                  }
                  className={mode === "days" && eventDays.includes(a) ? "font-bold underline" : ""}
                  aria-pressed={!!start && a >= start && b <= end}
                  onClick={() => select(a, b)}
                >
                  {mode === "days"
                    ? i + 1
                    : mode === "months"
                      ? format(first, { month: "short" })
                      : first.getUTCFullYear()}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="mt-2"
            onClick={() => {
              setStart("");
              setEnd("");
              close();
            }}
          >
            {all}
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            {en ? "Date from" : "Дата с"}
            <Input
              type="date"
              name="from"
              value={start}
              onChange={(e) => {
                setAnchor("");
                setStart(e.target.value);
              }}
            />
          </label>
          <label>
            {en ? "Date to" : "Дата по"}
            <Input
              type="date"
              name="to"
              value={end}
              onChange={(e) => {
                setAnchor("");
                setEnd(e.target.value);
              }}
            />
          </label>
        </div>
      </div>
    </details>
  );
}
