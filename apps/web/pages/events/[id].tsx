import Link from "next/link";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import { detail, startTime } from "../../app/events";

export async function getServerSideProps({ params, res }: GetServerSidePropsContext<{ id: string }>) {
  const event = await detail(params!.id);
  res.setHeader("Cache-Control", "private, no-store");
  res.statusCode = event === "gone" ? 410 : event === "missing" ? 404 : event === null ? 503 : 200;
  const time = event && typeof event === "object" ? startTime(event) : null;
  return { props: { event, time } };
}

export default function EventPage({ event, time }: InferGetServerSidePropsType<typeof getServerSideProps>) {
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
    <h2>Программа</h2><ol>{event.program.map((item, i) => <li key={i}>{item}</li>)}</ol>
    <h2>Спикеры</h2><ul>{event.speakers.map((name, i) => <li key={i}>{name}</li>)}</ul>
  </main>;
}
