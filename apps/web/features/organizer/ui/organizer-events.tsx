import Head from "next/head";
import { Spinner } from "@/components/ui/spinner";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { z } from "zod";
import { organizerApi, OrganizerRequestError, type OrganizerEvent } from "../api/organizer-events";
import { Participants } from "./participants";
import type { PublicLang } from "../../../app/events";
import { eventStamp, eventZone } from "@/lib/event-stamp";
import { EventArtwork } from "../../event-poster/ui/event-artwork";

export function OrganizerSummary({
  selected,
  lang,
}: {
  selected?: OrganizerEvent;
  lang: PublicLang;
}) {
  const summary = z
    .object({
      startsAt: z.string().datetime({ offset: true }),
      timezone: z.string(),
      format: z.enum(["online", "onsite", "hybrid"]).optional(),
      city: z.string(),
      venue: z.string(),
      theme: z.string().optional(),
      occupied: z.number().int().nonnegative(),
    })
    .safeParse(selected?.summary);
  if (!summary.success) return null;
  let time = "";
  try {
    time = eventStamp(summary.data.startsAt, eventZone(summary.data), lang, " · ");
  } catch {
    /* Не подменять неизвестную зону временем устройства. */
  }
  return (
    <section className="mb-4 flex flex-wrap items-center gap-2.5 border-b border-border py-4 min-[681px]:gap-[18px]">
      {summary.data.theme && (
        <EventArtwork theme={summary.data.theme} className="h-[3.375rem] w-[4.75rem] rounded-lg" />
      )}
      <div className="min-w-0 flex-1">
        {time && (
          <time className="font-semibold" dateTime={summary.data.startsAt}>
            {time}
          </time>
        )}
        <p className="m-0 text-sm text-muted-foreground">
          {summary.data.city}
          {selected?.fallbackFields?.includes("city") ? " (RU)" : ""}, {summary.data.venue}
          {selected?.fallbackFields?.includes("venue") ? " (RU)" : ""}
        </p>
      </div>
      <strong className="text-primary max-[680px]:basis-full">
        {lang === "en" ? "Occupied seats" : "Занято мест"}: {summary.data.occupied}
      </strong>
    </section>
  );
}

export function OrganizerEvents({ origin, lang }: { origin: string | null; lang: PublicLang }) {
  const en = lang === "en";
  const [events, setEvents] = useState<OrganizerEvent[]>([]);
  const [id, setId] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [search, setSearch] = useState("");
  const q = search.trim();
  const [state, setState] = useState<"loading" | "ready" | "login" | "denied" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const onError = useCallback((error: unknown) => {
    setEvents([]);
    setId("");
    setCancelled(false);
    setSearch("");
    const status = error instanceof OrganizerRequestError ? error.status : 0;
    setState(status === 401 ? "login" : [403, 404].includes(status) ? "denied" : "error");
  }, []);

  useEffect(() => {
    let active: AbortController | undefined;
    function clear() {
      active?.abort();
      setEvents([]);
      setId("");
      setCancelled(false);
      setSearch("");
      setState("loading");
    }
    async function load() {
      clear();
      if (document.hidden) return;
      if (!origin) {
        onError(null);
        return;
      }
      const controller = new AbortController();
      active = controller;
      try {
        const result = await organizerApi(origin, controller.signal).events(lang);
        if (controller.signal.aborted) return;
        setEvents(result.events);
        setId(result.events[0]?.id ?? "");
        setState("ready");
      } catch (error) {
        if (!controller.signal.aborted) onError(error);
      }
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void load();
    };
    void load();
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", load);
    return () => {
      active?.abort();
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", load);
    };
  }, [origin, attempt, onError, lang]);

  const selected = events.find((event) => event.id === id);
  return (
    <main className="max-[680px]:mt-6">
      <Head>
        <title>{en ? "Organizer dashboard | EventHub" : "Кабинет организатора | EventHub"}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <h1 className="mt-0 mb-4 font-serif text-[1.875rem]/[1.04] font-medium min-[681px]:mb-5 min-[681px]:text-[3.625rem]">
        {en ? "Participant list" : "Список участников"}
      </h1>
      {state === "login" && (
        <Link
          className="inline-flex min-h-11 items-center font-semibold underline hover:text-primary-hover"
          href={{
            pathname: "/login",
            query: { returnTo: `/organizer/events${en ? "?lang=en" : ""}`, lang },
          }}
        >
          {en ? "Sign in" : "Войти"}
        </Link>
      )}
      {(state === "denied" || state === "error") && (
        <>
          <p className="text-destructive" role="alert">
            {state === "denied"
              ? en
                ? "Access denied."
                : "Доступ закрыт."
              : en
                ? "Could not load data."
                : "Не удалось получить данные."}
          </p>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {en ? "Retry" : "Повторить"}
          </Button>
        </>
      )}
      {(state === "loading" || state === "ready") &&
        (state === "ready" && events.length === 0 ? (
          <p className="text-muted-foreground">
            {en ? "No events available." : "Нет доступных мероприятий."}
          </p>
        ) : (
          <>
            {selected?.overCapacity && (
              <p
                className="border-s-4 border-destructive bg-muted p-3 text-destructive"
                role="alert"
              >
                {en
                  ? "This event is over capacity. Existing registrations remain unchanged."
                  : "Мероприятие переполнено. Существующие записи не изменены."}
              </p>
            )}
            <label className="grid w-full max-w-[35rem] gap-1 text-sm leading-[1.45] font-semibold text-muted-foreground">
              {en ? "Event" : "Мероприятие"}
              <NativeSelect
                className="truncate text-base font-normal text-foreground"
                value={id}
                disabled={!id}
                onChange={(e) => setId(e.target.value)}
              >
                {events.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.title}
                    {event.fallbackFields?.includes("title") ? " (RU)" : ""}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {state === "loading" ? (
              <div className="mb-4 grid min-h-[5.5rem] place-items-center border-b border-border">
                <Spinner label={en ? "Loading events" : "Загружаем мероприятия"} />
              </div>
            ) : (
              <OrganizerSummary selected={selected} lang={lang} />
            )}
            <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-2">
              <label className="grid w-full max-w-[22.5rem] gap-1 text-sm leading-[1.45] font-semibold text-muted-foreground">
                {en ? "Find participants" : "Поиск участников"}
                <Input
                  className="text-base font-normal text-foreground"
                  type="search"
                  disabled={!id}
                  autoComplete="off"
                  aria-description={en ? "Search by name or email" : "Поиск по имени или почте"}
                  placeholder={en ? "Name or email" : "Имя или email"}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <label className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 text-sm font-semibold text-muted-foreground">
                <input
                  className="size-[18px] shrink-0 accent-primary"
                  type="checkbox"
                  disabled={!id}
                  checked={cancelled}
                  onChange={(e) => setCancelled(e.target.checked)}
                />
                {en ? "Include canceled" : "Включить отменённые"}
              </label>
              {origin && (
                <Participants
                  key={JSON.stringify([origin, id, cancelled, q])}
                  origin={origin}
                  id={id}
                  cancelled={cancelled}
                  q={q}
                  canCancel={selected?.canCancel ?? false}
                  onError={onError}
                  lang={lang}
                />
              )}
            </div>
          </>
        ))}
    </main>
  );
}
