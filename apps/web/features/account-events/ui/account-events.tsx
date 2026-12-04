import Head from "next/head";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cancelRegistration, getAccountEvent, listAccountEvents, logoutBrowser } from "@/lib/generated/clients";
import type { AccountEvent as Summary, GetAccountEvent200 as Details } from "@/lib/generated/types";
import { browserConfig } from "@/lib/transport";
import { Button } from "@/components/ui/button";
import type { PublicLang } from "../../../app/events";
import { cardReturnPath } from "../../login/model/return-path";

const paymentLabels = {
  ru: { checking: "Проверяем оплату", refunding: "Возврат в процессе", refunded: "Оплата возвращена",
    confirmed: "Запись подтверждена", canceled: "Оплата отменена" },
  en: { checking: "Payment is being checked", refunding: "Refund in progress", refunded: "Payment refunded",
    confirmed: "Registration confirmed", canceled: "Payment canceled" },
};
const seatLabels = {
  ru: { refunding: "Возврат за место в процессе", refunded: "Стоимость места возвращена",
    no_refund: "Запись отменена без возврата", canceled: "Запись отменена" },
  en: { refunding: "Seat refund in progress", refunded: "Seat cost refunded",
    no_refund: "Registration canceled without refund", canceled: "Registration canceled" },
};
type View = "loading" | "login" | "missing" | "error" | { events: Summary[] } | { detail: Details };

function PaymentStates({ payments, lang }: Pick<Summary, "payments"> & { lang: PublicLang }) {
  if (!payments?.length) return null;
  return <div aria-live="polite">{payments.map((payment, i) => <div key={payment.groupId}>
    <p>{payments.length > 1 && `${lang === "en" ? "Group" : "Группа"} ${i + 1}: `}
      {payment.status === "canceled" && payment.canceledSeats?.length
        ? (lang === "en" ? "Registrations canceled" : "Записи отменены") : paymentLabels[lang][payment.status]}</p>
    {!!payment.canceledSeats?.length && <ul>{payment.canceledSeats.map(seat =>
      <li key={seat.email}>{seat.email}: {seatLabels[lang][seat.status]}</li>)}</ul>}
  </div>)}</div>;
}

function Times({ event, lang }: { event: Summary; lang: PublicLang }) {
  const zone = event.format === "online" ? "Europe/Moscow" : event.timezone;
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const format = (timeZone: string) => new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", {
    timeZone, dateStyle: "long", timeStyle: "short",
  }).format(new Date(event.startsAt));
  return <div className="text-foreground"><time className="font-[650]" dateTime={event.startsAt}>{format(zone)} ({event.format === "online" ? (lang === "en" ? "Moscow" : "Москва") : event.city})</time>
    {zone !== local && <p className="text-[.9375rem] text-muted-foreground">{lang === "en" ? "Your time" : "Ваше время"}: {format(local)} ({local})</p>}</div>;
}

export function AccountEvents({ origin, id, lang }: { origin: string | null; id: string | null; lang: PublicLang }) {
  const en = lang === "en";
  const [view, setView] = useState<View>("loading");
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const cancellation = useRef<AbortController | null>(null);
  const path = `/me/events${id ? `/${encodeURIComponent(id)}` : ""}${en ? "?lang=en" : ""}`;
  useEffect(() => {
    if (view === "login") {
      const returnTo = cardReturnPath(location.pathname + location.search + location.hash);
      location.replace(`/login?${new URLSearchParams({ lang, returnTo })}`);
    }
  }, [view, lang]);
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
        const config = browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
        const response = id ? await getAccountEvent(encodeURIComponent(id), config) : await listAccountEvents(config);
        let data: View = response.status === 401 ? "login" : response.status === 404 ? "missing" : "error";
        if (response.ok) {
          const result = await response.json();
          data = "events" in result ? result : { detail: result };
        }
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
    if (!origin || !id || cancellation.current) return;
    const request = new AbortController();
    cancellation.current = request;
    setSending(true); setNotice("");
    try {
      const response = await cancelRegistration(encodeURIComponent(id), encodeURIComponent(registration),
        browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(10000)])));
      if (request.signal.aborted) return;
      if (response.status === 401) { setView("login"); return; }
      if (response.status === 409) { setNotice(en ? "The cancellation deadline has passed." : "Срок отмены записи истёк."); return; }
      if (response.status !== 204 && response.status !== 404) throw new Error();
      setNotice(response.status === 204 ? (en ? "Registration canceled." : "Запись отменена.") : (en ? "Registration is unavailable." : "Запись недоступна."));
    } catch {
      if (request.signal.aborted) return;
      setNotice(en ? "Could not confirm cancellation. Check your registrations." : "Не удалось подтвердить отмену. Проверьте список записей.");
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
    if (!origin) return;
    setLeaving(true);
    setView("loading");
    try {
      const response = await logoutBrowser({ Origin: location.origin }, browserConfig(origin, AbortSignal.timeout(10000)));
      if (!response.ok) throw new Error();
      window.location.replace(en ? "/me/events?lang=en" : "/me/events");
    } catch { setLeaving(false); window.alert(en ? "Could not sign out. Please try again." : "Не удалось выйти. Попробуйте ещё раз."); }
  }
  const detail = typeof view === "object" && "detail" in view ? view.detail : null;
  return <main className={id ? "max-w-4xl [@media(max-width:40rem)]:mt-8" : "max-w-4xl [&>[role=status]]:m-0 [&>[role=status]]:py-5 [&>[role=alert]]:m-0 [&>[role=alert]]:py-5 [&>[role=alert]]:text-muted-foreground [&>[role=alert]]:text-destructive"}><Head><title>{en ? "My events | EventHub" : "Мои мероприятия | EventHub"}</title><meta name="robots" content="noindex" /></Head>
    {id && <Link className="mb-3 inline-block text-[.9375rem]" href={en ? "/me/events?lang=en" : "/me/events"}>{en ? "My events" : "Мои мероприятия"}</Link>}
    <h1 className={`border-b-2 border-foreground pb-4 [font-family:Georgia,serif] ${id ? "mb-6 text-balance" : "mb-0"}`}>{detail?.title ?? (id ? (en ? "Event" : "Мероприятие") : (en ? "My events" : "Мои мероприятия"))}</h1>
    {view === "loading" && <p role="status">{en ? "Loading…" : "Загрузка…"}</p>}
    {view === "error" && <><p role="alert">{en ? "Could not load data." : "Не удалось загрузить данные."}</p>
      <Button type="button" variant="outline" onClick={() => setAttempt(attempt + 1)}>{en ? "Retry" : "Повторить"}</Button></>}
    {notice && view !== "login" && <p role="status">{notice}</p>}
    {view === "missing" && !notice && <p>{en ? "Event is unavailable." : "Мероприятие недоступно."}</p>}
    {typeof view === "object" && "events" in view && (view.events.length === 0 ? <p className="m-0 py-5 text-muted-foreground">{en ? "You have no events yet." : "У вас пока нет мероприятий."}</p> :
      <ul className="mx-0 mt-0 mb-4 list-none p-0">{view.events.map(event => <li key={event.id} className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-x-8 gap-y-4 border-b border-border py-5 [@media(max-width:40rem)]:grid-cols-1 [@media(max-width:40rem)]:gap-3 [&_p]:mx-0 [&_p]:mt-1 [&_p]:mb-0 [&>[aria-live]]:border-s-2 [&>[aria-live]]:border-border [&>[aria-live]]:ps-3.5 [&>[aria-live]]:text-[.9375rem]">
        <div className="[&>div]:text-[.9375rem] [&>div]:text-muted-foreground">
          <h2 className="mx-0 mt-0 mb-[.4rem] [font-family:Georgia,serif]"><Link className="text-primary underline decoration-1 hover:text-primary-hover" href={`/me/events/${encodeURIComponent(event.id)}${en ? "?lang=en" : ""}`}>{event.title}</Link></h2>
          <Times event={event} lang={lang} />
        </div>
        <PaymentStates payments={event.payments} lang={lang} />
      </li>)}</ul>)}
    {detail && <div className="max-w-3xl [@media(max-width:40rem)]:max-w-none"><section className="border-t-2 border-primary pt-4">
      <Times event={detail} lang={lang} /><p className="text-muted-foreground">{detail.city} · {detail.venue}</p><p>{detail.description}</p>
      {detail.streamUrl && <p className="mt-4"><a className="inline-flex min-h-11 items-center font-[650]" href={detail.streamUrl} referrerPolicy="no-referrer">{en ? "Go to stream" : "Перейти к трансляции"}</a></p>}
      <div className="mt-6 border-y border-border py-3 empty:hidden [&_p]:m-0 [&_p]:font-[650] [&_ul]:mx-0 [&_ul]:mt-1 [&_ul]:mb-0"><PaymentStates payments={detail.payments} lang={lang} /></div>
    </section>
      {detail.registrations.length > 0 && <h2 className="mt-8">{en ? "Event registrations" : "Записи на мероприятие"}</h2>}
      <ul className="list-none p-0">{detail.registrations.map(row => <li className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3.5" key={row.id}><span>{row.email}</span>
        <div className="flex flex-wrap gap-2">
        {selected === row.id ? <>
          <Button type="button" variant="destructive" disabled={sending} onClick={() => cancel(row.id)}>
            {sending ? (en ? "Canceling…" : "Отменяем…") : (en ? "Confirm cancellation" : "Подтвердить отмену")}</Button>
          <Button type="button" variant="outline" disabled={sending} onClick={() => setSelected(null)}>{en ? "Keep registration" : "Оставить запись"}</Button>
        </> : <Button type="button" variant="outline" disabled={sending}
          onClick={() => { setSelected(row.id); setNotice(""); }}>{en ? "Cancel registration" : "Отменить запись"}</Button>}</div>
      </li>)}</ul>
      {detail.program.length > 0 && <section className="mt-8 border-t border-border pt-1"><h2 className="mt-4">{en ? "Program" : "Программа"}</h2><ol>{detail.program.map((line, i) => <li className="wrap-anywhere py-[.35rem]" key={i}>{line}</li>)}</ol></section>}
      {detail.speakers.length > 0 && <section className="mt-8 border-t border-border pt-1"><h2 className="mt-4">{en ? "Speakers" : "Спикеры"}</h2><ul>{detail.speakers.map((name, i) => <li className="wrap-anywhere py-[.35rem]" key={i}>{name}</li>)}</ul></section>}</div>}
    {typeof view === "object" && <Button type="button" variant="ghost" disabled={sending} onClick={logout}>{en ? "Sign out" : "Выйти"}</Button>}
  </main>;
}
