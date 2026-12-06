import Head from "next/head";
import { Alert } from "@/components/ui/alert";
import { Empty } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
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
  const [generation, setGeneration] = useState(0);
  const refresh = useRef<() => void>(() => {});
  const stop = useRef<() => void>(() => {});
  const onError = useCallback((error: unknown) => {
    stop.current();
    setEvents([]);
    setId("");
    setCancelled(false);
    setSearch("");
    const status = error instanceof OrganizerRequestError ? error.status : 0;
    setState(status === 401 ? "login" : [403, 404].includes(status) ? "denied" : "error");
  }, []);

  useEffect(() => {
    let active: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let expiry: ReturnType<typeof setTimeout>;
    let identity: string | null = null;
    function stopRequests() {
      active?.abort();
      clearTimeout(timer);
      clearTimeout(expiry);
    }
    stop.current = stopRequests;
    function clear() {
      stopRequests();
      setEvents([]);
      setState("loading");
    }
    async function load() {
      active?.abort();
      clearTimeout(timer);
      if (document.hidden) return clear();
      if (!origin) {
        onError(null);
        return;
      }
      const controller = new AbortController();
      active = controller;
      const started = Date.now();
      try {
        const api = organizerApi(origin, controller.signal);
        const [result, nextIdentity] = await Promise.all([api.events(lang), api.identity()]);
        if (controller.signal.aborted) return;
        const remaining = started + 60000 - Date.now();
        if (remaining <= 0) return onError(null);
        const restore = nextIdentity !== null && nextIdentity === identity;
        identity = nextIdentity;
        if (!restore) {
          setSearch("");
          setCancelled(false);
          setGeneration((n) => n + 1);
        }
        setEvents(result.events);
        setId((previous) =>
          restore && result.events.some((event) => event.id === previous)
            ? previous
            : (result.events[0]?.id ?? ""),
        );
        setState("ready");
        clearTimeout(expiry);
        expiry = setTimeout(() => onError(null), remaining);
        timer = setTimeout(() => void load(), Math.max(0, remaining - 12000));
      } catch (error) {
        if (!controller.signal.aborted) onError(error);
      }
    }
    refresh.current = load;
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void load();
    };
    void load();
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopRequests();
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
            query: {
              returnTo: `/organizer/events${en ? "?lang=en" : ""}`,
              lang,
            },
          }}
        >
          {en ? "Sign in" : "Войти"}
        </Link>
      )}
      {(state === "denied" || state === "error") && (
        <>
          <Alert as="p" variant="destructive">
            {state === "denied"
              ? en
                ? "Access denied."
                : "Доступ закрыт."
              : en
                ? "Could not load data."
                : "Не удалось получить данные."}
          </Alert>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {en ? "Retry" : "Повторить"}
          </Button>
        </>
      )}
      {(state === "loading" || state === "ready") &&
        (state === "ready" && events.length === 0 ? (
          <Empty>{en ? "No events available." : "Нет доступных мероприятий."}</Empty>
        ) : (
          <>
            {selected?.overCapacity && (
              <Alert
                as="p"
                variant="destructive"
                className="border-s-4 border-destructive bg-muted p-3"
              >
                {en
                  ? "This event is over capacity. Existing registrations remain unchanged."
                  : "Мероприятие переполнено. Существующие записи не изменены."}
              </Alert>
            )}
            <div className="grid w-full max-w-[35rem] gap-1 text-sm leading-[1.45] font-semibold text-muted-foreground">
              <Select
                label={en ? "Event" : "Мероприятие"}
                className="truncate text-base font-normal text-foreground"
                value={selected?.id ?? ""}
                disabled={!selected}
                onValueChange={setId}
                items={events.map((event) => ({
                  value: event.id,
                  label: event.title + (event.fallbackFields?.includes("title") ? " (RU)" : ""),
                  lang: event.fallbackFields?.includes("title") ? "ru" : undefined,
                }))}
              />
            </div>
            {state === "loading" ? (
              <div className="mb-4 grid min-h-[5.5rem] place-items-center border-b border-border">
                <Spinner label={en ? "Loading events" : "Загружаем мероприятия"} />
              </div>
            ) : (
              <OrganizerSummary selected={selected} lang={lang} />
            )}
            <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-2">
              <Field
                disabled={!selected}
                className="w-full max-w-[22.5rem] text-sm leading-[1.45] font-semibold text-muted-foreground"
              >
                <FieldLabel>{en ? "Find participants" : "Поиск участников"}</FieldLabel>
                <Input
                  className="text-base font-normal text-foreground"
                  type="search"
                  autoComplete="off"
                  aria-description={en ? "Search by name or email" : "Поиск по имени или почте"}
                  placeholder={en ? "Name or email" : "Имя или email"}
                  value={selected ? search : ""}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </Field>
              <label className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 text-sm font-semibold text-muted-foreground">
                <Checkbox
                  disabled={!selected}
                  checked={!!selected && cancelled}
                  onCheckedChange={setCancelled}
                />
                {en ? "Include canceled" : "Включить отменённые"}
              </label>
              {origin && (
                <Participants
                  key={JSON.stringify([origin, generation, selected?.id, cancelled, q])}
                  origin={origin}
                  id={selected?.id ?? ""}
                  cancelled={cancelled}
                  q={q}
                  canCancel={selected?.canCancel ?? false}
                  onError={onError}
                  onCancelled={() => refresh.current()}
                  lang={lang}
                />
              )}
            </div>
          </>
        ))}
    </main>
  );
}
