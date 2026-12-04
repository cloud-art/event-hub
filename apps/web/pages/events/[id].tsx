import Link from "next/link";
import Head from "next/head";
import { useEffect, useState } from "react";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import { availability, detail, eventTime, publicLang, startTime, type PublicLang } from "../../app/events";
import { Registration } from "../../features/registration";
import { accountApiOrigin } from "../../lib/account-api-origin";

export async function getServerSideProps({ params, query, req, res, resolvedUrl }: GetServerSidePropsContext<{ id: string }>) {
  const lang = publicLang(query.lang);
  const event = await detail(params!.id, lang);
  res.setHeader("Cache-Control", "private, no-store");
  res.statusCode = event === "gone" ? 410 : event === "missing" ? 404 : event === null ? 503 : 200;
  const time = event && typeof event === "object" ? startTime(event, lang) : null;
  const remaining = event && typeof event === "object" ? (await availability(event.id)).remaining : null;
  const apiOrigin = process.env.CONTENT_SOURCE === "bitrix" ? accountApiOrigin(req.headers.host) : null;
  const selection = new URLSearchParams();
  for (const key of ["q", "city", "from", "to", "theme", "seats", "sort"]) {
    const value = query[key];
    if (typeof value === "string" && value) selection.set(key, value);
  }
  if (lang === "en" || query.lang === "ru") selection.set("lang", lang);
  return { props: { event, time, remaining, resolvedUrl, apiOrigin, lang, catalogPath: selection.size ? `/?${selection}` : "/" } };
}

function HallAvailability({ id, initial, lang, online }: { id: string; initial: number | null; lang: PublicLang; online: boolean }) {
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
  if (online) return null;
  if (remaining === null) return <p role="status">{lang === "en" ? "The number of available hall seats is unknown." : "Число свободных мест в зале неизвестно."}</p>;
  return <p className={`w-fit rounded-lg px-[.55rem] py-[.2rem] font-semibold ${remaining > 0 ? "bg-success text-success-foreground" : "bg-muted"}`} aria-live="polite">{lang === "en"
    ? `Hall: ${remaining === 0 ? "No seats available" : `seats available: ${remaining}`}`
    : `Зал: ${remaining === 0 ? "Нет свободных мест" : `свободных мест: ${remaining}`}`}</p>;
}

export default function EventPage({ event, time, remaining, resolvedUrl, apiOrigin, lang, catalogPath }: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const en = lang === "en";
  const catalogLink = <Link href={catalogPath}>{en ? "Back to events" : "К расписанию"}</Link>;
  const [returnTo, setReturnTo] = useState(resolvedUrl);
  useEffect(() => {
    const update = () => setReturnTo(location.pathname + location.search + location.hash);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [resolvedUrl]);
  if (event === "gone" || event === "missing") return <main className="border-t-2 border-primary py-6">
    <h1>{event === "gone" ? (en ? "Page removed" : "Страница удалена") : (en ? "Event not found" : "Мероприятие не найдено")}</h1>
    {catalogLink}
  </main>;
  if (!event) return <main className="border-t-2 border-primary py-6"><p role="alert">{en ? "Could not load the event." : "Не удалось загрузить мероприятие."}</p>{catalogLink}</main>;
  const content = (field: string, value: string) => en && event.fallbackFields?.includes(field)
    ? <><span lang="ru">{value}</span> <small>(in Russian)</small></> : value;
  const price = event.price !== null && event.price !== undefined && /^\d+(?:\.\d{1,2})?$/.test(event.price)
    ? Number(event.price) : null;
  const termsTime = event.registrationOpensAt ? eventTime(event, event.registrationOpensAt, lang) : null;
  return <main>
    <Head>
      <title>{`${event.title} | EventHub`}</title>
      <meta name="description" content={event.description} />
      <meta property="og:title" content={event.title} />
      <meta property="og:description" content={event.description} />
      <meta property="og:type" content="website" />
      <meta property="og:locale" content={en ? "en_GB" : "ru_RU"} />
    </Head>
    {catalogLink}
    <div className="mt-5 mb-8 bg-primary p-8 text-primary-foreground [@media(max-width:48rem)]:p-5">
      <h1 className="m-0 mb-4 text-balance [font:500_3.25rem/1.08_Georgia,serif] [@media(max-width:48rem)]:text-[2.25rem]">{content("title", event.title)}</h1>
      <p className="max-w-[62ch]">{content("description", event.description)}</p>
    </div>
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-8 [@media(max-width:48rem)]:flex [@media(max-width:48rem)]:flex-col [@media(max-width:48rem)]:gap-6">
    <section className="col-start-2 row-start-1 min-w-0 border-t-2 border-primary [&>a]:inline-flex [&>a]:min-h-[44px] [&>a]:items-center" aria-label={en ? "Participation" : "Участие"}>
    <p><time className="font-[650]" dateTime={event.startsAt}>{time}</time> ({event.format === "online" ? (en ? "Moscow time" : "Московское время") : event.timezone})</p>
    <p>{content("city", event.city)} · {content("venue", event.venue)}</p>
    {(event.theme || price !== null || termsTime) && <div className="my-4 border-y border-border py-3" aria-label={en ? "Event terms" : "Условия участия"}>
      {event.theme && <p className="m-0">{en ? "Theme" : "Тема"}: {content("theme", event.theme)}</p>}
      {price !== null && <p className="m-0">{price === 0
        ? (en ? "Free participation" : "Бесплатное участие")
        : `${en ? "Price" : "Стоимость"}: ${price.toLocaleString(en ? "en-GB" : "ru-RU", { style: "currency", currency: "RUB" })}`}</p>}
      {termsTime && <p className="m-0">{en ? "Registration opens" : "Запись открывается"}: <time dateTime={event.registrationOpensAt!}>{termsTime}</time>
        {" "}({event.format === "online" ? (en ? "Moscow time" : "Московское время") : event.timezone})</p>}
    </div>}
    {event.hallCapacity != null && <p>{en ? "Hall capacity" : "Вместимость зала"}: {event.hallCapacity}</p>}
    <HallAvailability key={event.id} id={event.id} initial={remaining} lang={lang} online={event.format === "online"} />
    {apiOrigin ? <Registration key={event.id} origin={apiOrigin} id={event.id}
      lang={lang} returnTo={returnTo} accountPath={`/me/events/${encodeURIComponent(event.id)}${en ? "?lang=en" : ""}`} />
      : <Link href={{ pathname: "/login", query: { lang, returnTo } }}>{en ? "Sign in" : "Войти"}</Link>}
    </section><section id="program" className="col-start-1 row-start-1 min-w-0 border-t border-border [&_h2]:[font:500_1.75rem/1.2_Georgia,serif] [&_li]:border-b [&_li]:border-border [&_li]:py-[.4rem]">
    <h2>{en ? "Program" : "Программа"}</h2><ol>{event.program.map((item, i) => <li key={i}>{content(`program.${i}`, item)}</li>)}</ol>
    <h2>{en ? "Speakers" : "Спикеры"}</h2><ul>{event.speakers.map((name, i) => <li key={i}>{content(`speakers.${i}`, name)}</li>)}</ul>
    </section></div>
  </main>;
}
