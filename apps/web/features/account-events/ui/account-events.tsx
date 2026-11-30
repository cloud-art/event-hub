import Head from "next/head";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { EventItem } from "../../../app/events";

type Summary = Pick<EventItem, "id" | "title" | "startsAt" | "timezone" | "city"> & { format?: string };
type Details = Summary & EventItem & { streamUrl?: string };
type View = "loading" | "login" | "missing" | "error" | { events: Summary[] } | { detail: Details };

function Times({ event }: { event: Summary }) {
  const zone = event.format === "online" ? "Europe/Moscow" : event.timezone;
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const format = (timeZone: string) => new Intl.DateTimeFormat("ru-RU", {
    timeZone, dateStyle: "long", timeStyle: "short",
  }).format(new Date(event.startsAt));
  return <div><time dateTime={event.startsAt}>{format(zone)} ({event.format === "online" ? "Москва" : event.city})</time>
    {zone !== local && <p>Ваше время: {format(local)} ({local})</p>}</div>;
}

export function AccountEvents({ origin, id }: { origin: string | null; id: string | null }) {
  const [view, setView] = useState<View>("loading");
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const path = `/me/events${id ? `/${encodeURIComponent(id)}` : ""}`;
  useEffect(() => {
    if (leaving) return;
    let active: AbortController | undefined;
    function clear() {
      active?.abort();
      setView("loading");
    }
    async function load() {
      clear();
      if (document.hidden) return;
      if (!origin) { setView("error"); return; }
      const request = new AbortController();
      active = request;
      try {
        const response = await fetch(`${origin}/api/v1${path}`, { credentials: "include", cache: "no-store",
          redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]) });
        const data: View = response.status === 401 ? "login" : response.status === 404 ? "missing" :
          !response.ok ? "error" : id ? { detail: await response.json() } : await response.json();
        if (!request.signal.aborted) setView(data);
      } catch { if (!request.signal.aborted) setView("error"); }
    }
    void load();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", load);
    return () => { active?.abort(); window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore); document.removeEventListener("visibilitychange", load); };
  }, [origin, id, path, attempt, leaving]);
  async function logout() {
    setLeaving(true);
    setView("loading");
    try {
      const response = await fetch(`${origin}/api/v1/sessions/browser`, { method: "DELETE", credentials: "include",
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      window.location.replace("/me/events");
    } catch { setLeaving(false); window.alert("Не удалось выйти. Попробуйте ещё раз."); }
  }
  const detail = typeof view === "object" && "detail" in view ? view.detail : null;
  return <main><Head><title>Мои мероприятия | EventHub</title><meta name="robots" content="noindex" /></Head>
    {id && <Link href="/me/events">Мои мероприятия</Link>}
    <h1>{detail?.title ?? (id ? "Мероприятие" : "Мои мероприятия")}</h1>
    {view === "loading" && <p role="status">Загрузка…</p>}
    {view === "login" && <Link href={{ pathname: "/login", query: { returnTo: path } }}>Войти</Link>}
    {view === "error" && <><p role="alert">Не удалось загрузить данные.</p><button className="account-action" onClick={() => setAttempt(attempt + 1)}>Повторить</button></>}
    {view === "missing" && <p>Мероприятие недоступно.</p>}
    {typeof view === "object" && "events" in view && (view.events.length === 0 ? <p>У вас пока нет мероприятий.</p> :
      <ul className="catalog">{view.events.map(event => <li key={event.id}><Times event={event} />
        <h2><Link href={`/me/events/${encodeURIComponent(event.id)}`}>{event.title}</Link></h2></li>)}</ul>)}
    {detail && <><Times event={detail} /><p>{detail.city} · {detail.venue}</p><p>{detail.description}</p>
      {detail.streamUrl && <p><a href={detail.streamUrl} referrerPolicy="no-referrer">Перейти к трансляции</a></p>}
      {detail.program.length > 0 && <><h2>Программа</h2><ol>{detail.program.map((line, i) => <li key={i}>{line}</li>)}</ol></>}
      {detail.speakers.length > 0 && <><h2>Спикеры</h2><ul>{detail.speakers.map((name, i) => <li key={i}>{name}</li>)}</ul></>}</>}
    {typeof view === "object" && <button className="account-action" onClick={logout}>Выйти</button>}
  </main>;
}
