import Link from "next/link";
import { useEffect, useState } from "react";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import { availability, detail, publicLang, startTime, type PublicLang } from "../../app/events";
import { Registration } from "../../features/registration";

export async function getServerSideProps({ params, query, res, resolvedUrl }: GetServerSidePropsContext<{ id: string }>) {
  const lang = publicLang(query.lang);
  const event = await detail(params!.id, lang);
  res.setHeader("Cache-Control", "private, no-store");
  res.statusCode = event === "gone" ? 410 : event === "missing" ? 404 : event === null ? 503 : 200;
  const time = event && typeof event === "object" ? startTime(event, lang) : null;
  const remaining = event && typeof event === "object" ? (await availability(event.id)).remaining : null;
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  const apiOrigin = process.env.CONTENT_SOURCE === "bitrix" && /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null;
  return { props: { event, time, remaining, resolvedUrl, apiOrigin, lang } };
}

function HallAvailability({ id, initial, lang }: { id: string; initial: number | null; lang: PublicLang }) {
  const [remaining, setRemaining] = useState(initial);
  useEffect(() => {
    let active = true;
    let pending = false;
    const timer = window.setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(`/api/events/${encodeURIComponent(id)}/availability`, {
          cache: "no-store", signal: AbortSignal.timeout(1900),
        });
        if (active && (response.status === 410 || response.status === 404)) {
          window.location.reload();
          return;
        }
        const data = response.ok ? await response.json() : null;
        if (active) setRemaining(data?.remaining ?? null);
      } catch {
        if (active) setRemaining(null);
      } finally {
        pending = false;
      }
    }, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id]);
  if (remaining === null) return null;
  return <p aria-live="polite">{lang === "en"
    ? `Hall: ${remaining === 0 ? "No seats available" : `seats available: ${remaining}`}`
    : `Зал: ${remaining === 0 ? "Нет свободных мест" : `свободных мест: ${remaining}`}`}</p>;
}

export default function EventPage({ event, time, remaining, resolvedUrl, apiOrigin, lang }: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const en = lang === "en";
  const catalogLink = <Link href={en ? "/?lang=en" : "/"}>{en ? "All events" : "Все мероприятия"}</Link>;
  const [returnTo, setReturnTo] = useState(resolvedUrl);
  useEffect(() => {
    const update = () => setReturnTo(location.pathname + location.search + location.hash);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [resolvedUrl]);
  if (event === "gone" || event === "missing") return <main>
    <h1>{event === "gone" ? (en ? "Page removed" : "Страница удалена") : (en ? "Event not found" : "Мероприятие не найдено")}</h1>
    {catalogLink}
  </main>;
  if (!event) return <main><p role="alert">{en ? "Could not load the event." : "Не удалось загрузить мероприятие."}</p>{catalogLink}</main>;
  const content = (field: string, value: string) => en && event.fallbackFields?.includes(field)
    ? <><span lang="ru">{value}</span> <small>(in Russian)</small></> : value;
  return <main>
    {catalogLink}
    <h1>{content("title", event.title)}</h1><p>{content("description", event.description)}</p>
    <p><time dateTime={event.startsAt}>{time}</time> ({event.format === "online" ? (en ? "Moscow time" : "Московское время") : event.timezone})</p>
    <p>{content("city", event.city)} · {content("venue", event.venue)}</p>
    {event.hallCapacity != null && <p>{en ? "Hall capacity" : "Вместимость зала"}: {event.hallCapacity}</p>}
    <HallAvailability key={event.id} id={event.id} initial={remaining} lang={lang} />
    {apiOrigin ? <Registration key={event.id} endpoint={`${apiOrigin}/api/v1/events/${encodeURIComponent(event.id)}`}
      lang={lang} returnTo={returnTo} accountPath={`/me/events/${encodeURIComponent(event.id)}`} />
      : <Link href={{ pathname: "/login", query: { returnTo } }}>{en ? "Sign in" : "Войти"}</Link>}
    <h2>{en ? "Program" : "Программа"}</h2><ol>{event.program.map((item, i) => <li key={i}>{content(`program.${i}`, item)}</li>)}</ol>
    <h2>{en ? "Speakers" : "Спикеры"}</h2><ul>{event.speakers.map((name, i) => <li key={i}>{content(`speakers.${i}`, name)}</li>)}</ul>
  </main>;
}
