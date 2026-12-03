import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { organizerApi, OrganizerRequestError, type OrganizerEvent } from "../api/organizer-events";
import { Participants } from "./participants";

export function OrganizerEvents({ origin }: { origin: string | null }) {
  const [events, setEvents] = useState<OrganizerEvent[]>([]);
  const [id, setId] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "login" | "denied" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const onError = useCallback((error: unknown) => {
    setEvents([]); setId(""); setCancelled(false);
    const status = error instanceof OrganizerRequestError ? error.status : 0;
    setState(status === 401 ? "login" : [403, 404].includes(status) ? "denied" : "error");
  }, []);

  useEffect(() => {
    let active: AbortController | undefined;
    function clear() {
      active?.abort();
      setEvents([]); setId(""); setCancelled(false); setState("loading");
    }
    async function load() {
      clear();
      if (document.hidden) return;
      if (!origin) { onError(null); return; }
      const controller = new AbortController();
      active = controller;
      try {
        const result = await organizerApi(origin, controller.signal).events();
        if (controller.signal.aborted) return;
        setEvents(result.events); setId(result.events[0]?.id ?? ""); setState("ready");
      } catch (error) { if (!controller.signal.aborted) onError(error); }
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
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
  }, [origin, attempt, onError]);

  return <main><Head><title>Кабинет организатора | EventHub</title><meta name="robots" content="noindex" /></Head>
    <h1 className="border-b-2 border-foreground pb-4 font-serif">Кабинет организатора</h1>
    {state === "loading" && <p className="text-muted-foreground" role="status">Загружаем мероприятия…</p>}
    {state === "login" && <Link className="inline-flex min-h-11 items-center font-semibold underline hover:text-primary-hover" href="/login?returnTo=/organizer/events">Войти</Link>}
    {(state === "denied" || state === "error") && <>
      <p className="text-destructive" role="alert">{state === "denied" ? "Доступ закрыт." : "Не удалось получить данные."}</p>
      <Button variant="outline" onClick={() => setAttempt(n => n + 1)}>Повторить</Button>
    </>}
    {state === "ready" && (events.length === 0 ? <p className="text-muted-foreground">Нет доступных мероприятий.</p> : <>
      <label className="grid w-full max-w-md gap-1 text-sm font-medium text-foreground">
        Мероприятие
        <NativeSelect className="truncate" value={id} onChange={e => setId(e.target.value)}>
          {events.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}
        </NativeSelect>
      </label>
      <h2>Участники</h2>
      <label className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 text-sm text-foreground">
        <input className="size-4 shrink-0 accent-primary" type="checkbox" checked={cancelled} onChange={e => setCancelled(e.target.checked)} />
        Включить отменённые записи
      </label>
      {origin && <Participants key={`${id}:${cancelled}`} origin={origin} id={id} cancelled={cancelled} onError={onError} />}
    </>)}
  </main>;
}
