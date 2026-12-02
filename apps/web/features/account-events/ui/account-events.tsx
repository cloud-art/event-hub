import Head from "next/head";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { EventItem } from "../../../app/events";

const paymentLabels = {
  checking: "Проверяем оплату", refunding: "Возврат в процессе", refunded: "Оплата возвращена",
  confirmed: "Запись подтверждена", canceled: "Оплата отменена",
};
const seatLabels = { refunding: "Возврат за место в процессе", refunded: "Стоимость места возвращена",
  no_refund: "Запись отменена без возврата", canceled: "Запись отменена" };
type Payment = { groupId: string; status: keyof typeof paymentLabels;
  canceledSeats?: { email: string; status: keyof typeof seatLabels }[] };
type Summary = Pick<EventItem, "id" | "title" | "startsAt" | "timezone" | "city"> & { format?: string; payments?: Payment[] };
type Details = Summary & EventItem & { streamUrl?: string; registrations: { id: string; email: string }[] };
type View = "loading" | "login" | "missing" | "error" | { events: Summary[] } | { detail: Details };

function PaymentStates({ payments }: { payments?: Payment[] }) {
  if (!payments?.length) return null;
  return <div aria-live="polite">{payments.map((payment, i) => <div key={payment.groupId}>
    <p>{payments.length > 1 && `Группа ${i + 1}: `}
      {payment.status === "canceled" && payment.canceledSeats?.length ? "Записи отменены" : paymentLabels[payment.status]}</p>
    {!!payment.canceledSeats?.length && <ul>{payment.canceledSeats.map(seat =>
      <li key={seat.email}>{seat.email}: {seatLabels[seat.status]}</li>)}</ul>}
  </div>)}</div>;
}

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
  const [selected, setSelected] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const cancellation = useRef<AbortController | null>(null);
  const path = `/me/events${id ? `/${encodeURIComponent(id)}` : ""}`;
  useEffect(() => {
    if (leaving) return;
    let active: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function clear() {
      clearTimeout(timer);
      active?.abort();
      setView("loading");
    }
    async function load(background = false) {
      if (!background) clear();
      if (document.hidden) return;
      if (!origin) { setView("error"); return; }
      const request = new AbortController();
      active = request;
      try {
        const response = await fetch(`${origin}/api/v1${path}`, { credentials: "include", cache: "no-store",
          redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]) });
        const data: View = response.status === 401 ? "login" : response.status === 404 ? "missing" :
          !response.ok ? "error" : id ? { detail: await response.json() } : await response.json();
        if (!request.signal.aborted) {
          setView(data);
          const events = typeof data !== "object" ? [] : "detail" in data ? [data.detail] : data.events;
          if (events.some(event => event.payments?.some(p => p.status === "checking" || p.status === "refunding"
            || p.canceledSeats?.some(seat => seat.status === "refunding")))) {
            timer = setTimeout(() => void load(true), 5000);
          }
        }
      } catch { if (!request.signal.aborted) setView("error"); }
    }
    void load();
    function resetAction() {
      cancellation.current?.abort();
      cancellation.current = null;
      setSelected(null); setSending(false); setNotice("");
    }
    const hide = () => { resetAction(); clear(); };
    const visibility = () => { resetAction(); void load(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibility);
    return () => { clearTimeout(timer); active?.abort(); cancellation.current?.abort(); window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore); document.removeEventListener("visibilitychange", visibility); };
  }, [origin, id, path, attempt, leaving]);
  async function cancel(registration: string) {
    if (!origin || cancellation.current) return;
    const request = new AbortController();
    cancellation.current = request;
    setSending(true); setNotice("");
    try {
      const response = await fetch(`${origin}/api/v1${path}/registrations/${encodeURIComponent(registration)}`, {
        method: "DELETE", credentials: "include", cache: "no-store", redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      });
      if (request.signal.aborted) return;
      if (response.status === 401) { setView("login"); return; }
      if (response.status === 409) { setNotice("Срок отмены записи истёк."); return; }
      if (response.status !== 204 && response.status !== 404) throw new Error();
      setNotice(response.status === 204 ? "Запись отменена." : "Запись недоступна.");
    } catch {
      if (request.signal.aborted) return;
      setNotice("Не удалось подтвердить отмену. Проверьте список записей.");
    } finally {
      if (!request.signal.aborted) {
        cancellation.current = null;
        setSelected(null); setSending(false);
      }
    }
    setView("loading");
    setAttempt(value => value + 1);
  }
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
    {notice && view !== "login" && <p role="status">{notice}</p>}
    {view === "missing" && !notice && <p>Мероприятие недоступно.</p>}
    {typeof view === "object" && "events" in view && (view.events.length === 0 ? <p>У вас пока нет мероприятий.</p> :
      <ul className="catalog">{view.events.map(event => <li key={event.id}><Times event={event} />
        <h2><Link href={`/me/events/${encodeURIComponent(event.id)}`}>{event.title}</Link></h2><PaymentStates payments={event.payments} /></li>)}</ul>)}
    {detail && <><Times event={detail} /><p>{detail.city} · {detail.venue}</p><p>{detail.description}</p>
      {detail.streamUrl && <p><a href={detail.streamUrl} referrerPolicy="no-referrer">Перейти к трансляции</a></p>}
      <PaymentStates payments={detail.payments} />
      {detail.registrations.length > 0 && <h2>Записи на мероприятие</h2>}
      <ul>{detail.registrations.map(row => <li key={row.id}><span>{row.email}</span>{" "}
        {selected === row.id ? <>
          <button type="button" className="account-action" disabled={sending} onClick={() => cancel(row.id)}>
            {sending ? "Отменяем…" : "Подтвердить отмену"}</button>{" · "}
          <button type="button" className="account-action" disabled={sending} onClick={() => setSelected(null)}>Оставить запись</button>
        </> : <button type="button" className="account-action" disabled={sending}
          onClick={() => { setSelected(row.id); setNotice(""); }}>Отменить запись</button>}
      </li>)}</ul>
      {detail.program.length > 0 && <><h2>Программа</h2><ol>{detail.program.map((line, i) => <li key={i}>{line}</li>)}</ol></>}
      {detail.speakers.length > 0 && <><h2>Спикеры</h2><ul>{detail.speakers.map((name, i) => <li key={i}>{name}</li>)}</ul></>}</>}
    {typeof view === "object" && <button className="account-action" disabled={sending} onClick={logout}>Выйти</button>}
  </main>;
}
