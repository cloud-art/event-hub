import Link from "next/link";
import { useEffect, useState } from "react";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import { availability, detail, startTime } from "../../app/events";
import { Registration } from "../../features/registration";

export async function getServerSideProps({ params, res, resolvedUrl }: GetServerSidePropsContext<{ id: string }>) {
  const event = await detail(params!.id);
  res.setHeader("Cache-Control", "private, no-store");
  res.statusCode = event === "gone" ? 410 : event === "missing" ? 404 : event === null ? 503 : 200;
  const time = event && typeof event === "object" ? startTime(event) : null;
  const remaining = event && typeof event === "object" ? (await availability(event.id)).remaining : null;
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  const apiOrigin = process.env.CONTENT_SOURCE === "bitrix" && /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null;
  return { props: { event, time, remaining, resolvedUrl, apiOrigin } };
}

function HallAvailability({ id, initial }: { id: string; initial: number | null }) {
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
  return remaining === null ? null : <p aria-live="polite">Зал: {remaining === 0 ? "Нет свободных мест" : `свободных мест: ${remaining}`}</p>;
}

export default function EventPage({ event, time, remaining, resolvedUrl, apiOrigin }: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const [returnTo, setReturnTo] = useState(resolvedUrl);
  useEffect(() => {
    const update = () => setReturnTo(location.pathname + location.search + location.hash);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [resolvedUrl]);
  if (event === "gone" || event === "missing") return <main>
    <h1>{event === "gone" ? "Страница удалена" : "Мероприятие не найдено"}</h1>
    <Link href="/">Все мероприятия</Link>
  </main>;
  if (!event) return <main><p role="alert">Не удалось загрузить мероприятие.</p></main>;
  return <main>
    <Link href="/">Все мероприятия</Link>
    <h1>{event.title}</h1><p>{event.description}</p>
    <p><time dateTime={event.startsAt}>{time}</time> ({event.timezone})</p>
    <p>{event.city} · {event.venue}</p>
    {event.hallCapacity != null && <p>Вместимость зала: {event.hallCapacity}</p>}
    <HallAvailability key={event.id} id={event.id} initial={remaining} />
    {apiOrigin ? <Registration key={event.id} endpoint={`${apiOrigin}/api/v1/events/${encodeURIComponent(event.id)}`} returnTo={returnTo} />
      : <Link href={{ pathname: "/login", query: { returnTo } }}>Войти</Link>}
    <h2>Программа</h2><ol>{event.program.map((item, i) => <li key={i}>{item}</li>)}</ol>
    <h2>Спикеры</h2><ul>{event.speakers.map((name, i) => <li key={i}>{name}</li>)}</ul>
  </main>;
}
