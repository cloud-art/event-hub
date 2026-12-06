import Link from "next/link";
import Head from "next/head";
import { useEffect, useState } from "react";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import {
  availability,
  detail,
  eventTime,
  publicLang,
  publicPrice,
  startTime,
  type PublicLang,
} from "../../app/events";
import { Registration } from "../../features/registration";
import { accountApiOrigin } from "../../lib/account-api-origin";
import { eventStamp, eventZone } from "../../lib/event-stamp";
import { EventArtwork } from "../../features/event-poster";
import { catalogQuery, readCatalogFilters } from "../../features/catalog-filters/query";
import { headerSession, registrationSession } from "../../lib/server-session";

export async function getServerSideProps({
  params,
  query,
  req,
  res,
  resolvedUrl,
}: GetServerSidePropsContext<{ id: string }>) {
  const lang = publicLang(query.lang);
  const [loaded, navigation] = await Promise.all([
    detail(params!.id, lang),
    headerSession(req.headers.host, req.cookies["__Host-eventhub"]),
  ]);
  res.setHeader("Cache-Control", "private, no-store");
  const apiOrigin =
    process.env.CONTENT_SOURCE === "bitrix" ? accountApiOrigin(req.headers.host) : null;
  const [seats, registration] =
    loaded && typeof loaded === "object"
      ? await Promise.all([
          availability(loaded.id),
          apiOrigin
            ? registrationSession(loaded.id, req.headers.host, req.cookies["__Host-eventhub"])
            : null,
        ])
      : [null, null];
  const event = seats?.status === 404 ? "missing" : seats?.status === 410 ? "gone" : loaded;
  res.statusCode = event === "gone" ? 410 : event === "missing" ? 404 : event === null ? 503 : 200;
  const time =
    event && typeof event === "object"
      ? event.format === "online"
        ? startTime(event, lang)
        : eventStamp(event.startsAt, event.timezone, lang)
      : null;
  const catalogPath = catalogQuery(
    lang === "en" || query.lang === "ru" ? `/?lang=${lang}` : "/",
    readCatalogFilters(query),
  );
  return {
    props: {
      event,
      time,
      remaining: seats?.remaining ?? null,
      registration: event && typeof event === "object" ? registration : null,
      headerSession: navigation,
      resolvedUrl,
      apiOrigin,
      lang,
      catalogPath,
    },
  };
}

function HallAvailability({
  id,
  initial,
  lang,
  online,
}: {
  id: string;
  initial: number | null;
  lang: PublicLang;
  online: boolean;
}) {
  const [remaining, setRemaining] = useState(initial);
  useEffect(() => {
    let active = true;
    let pending = false;
    const timer = window.setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(`/api/events/${encodeURIComponent(id)}/availability`, {
          cache: "no-store",
          signal: AbortSignal.timeout(1900),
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
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id]);
  if (online) return null;
  if (remaining === null)
    return (
      <p role="status">
        {lang === "en"
          ? "The number of available hall seats is unknown."
          : "Число свободных мест в зале неизвестно."}
      </p>
    );
  return (
    <p
      className={`w-fit ${remaining > 0 ? "text-success-foreground" : "font-semibold"}`}
      aria-live="polite"
    >
      {lang === "en"
        ? `Hall: ${remaining === 0 ? "No seats available" : `seats available: ${remaining}`}`
        : `Зал: ${remaining === 0 ? "Нет свободных мест" : `свободных мест: ${remaining}`}`}
    </p>
  );
}

export default function EventPage({
  event,
  time,
  remaining,
  resolvedUrl,
  apiOrigin,
  lang,
  catalogPath,
  registration,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const en = lang === "en";
  const catalogLink = (
    <a
      className="inline-flex min-h-11 items-center gap-1 font-semibold no-underline"
      href={`${catalogPath}#catalog-results`}
    >
      <span aria-hidden="true">‹</span>
      {en ? "Back to events" : "К расписанию"}
    </a>
  );
  const [returnTo, setReturnTo] = useState(resolvedUrl);
  useEffect(() => {
    const update = () => setReturnTo(location.pathname + location.search + location.hash);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [resolvedUrl]);
  if (!event || event === "gone" || event === "missing")
    return (
      <main className="border-t border-input py-6">
        <h1 className="font-serif font-medium" role={!event ? "alert" : undefined}>
          {!event
            ? en
              ? "Could not load the event."
              : "Не удалось загрузить мероприятие."
            : event === "gone"
              ? en
                ? "Page removed"
                : "Страница удалена"
              : en
                ? "Event not found"
                : "Мероприятие не найдено"}
        </h1>
        {!event && (
          <a className="me-4 inline-flex min-h-11 items-center" href={resolvedUrl}>
            {en ? "Retry" : "Повторить"}
          </a>
        )}
        {catalogLink}
      </main>
    );
  const content = (field: string, value: string) =>
    en && event.fallbackFields?.includes(field) ? (
      <>
        <span lang="ru">{value}</span> <small>(in Russian)</small>
      </>
    ) : (
      value
    );
  const price = publicPrice(event.price, lang);
  const termsTime = event.registrationOpensAt
    ? eventTime(event, event.registrationOpensAt, lang)
    : null;
  return (
    <main className="event-detail mt-1 min-[681px]:mt-3.5">
      <Head>
        <title>{`${event.title} | EventHub`}</title>
        <meta name="description" content={event.description} />
        <meta property="og:title" content={event.title} />
        <meta property="og:description" content={event.description} />
        <meta property="og:type" content="website" />
        <meta property="og:locale" content={en ? "en_GB" : "ru_RU"} />
      </Head>
      {catalogLink}
      <div className="mt-1 grid border-y border-border min-[681px]:mt-3.5 min-[681px]:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <section
          className="min-w-0 py-[18px] min-[681px]:py-7 min-[681px]:pe-8"
          aria-label={en ? "Participation" : "Участие"}
        >
          <h1 className="m-0 mb-3 max-w-[19ch] [font:500_2.375rem/1.04_Georgia,serif] min-[681px]:mb-4 min-[681px]:text-[3.625rem]">
            {content("title", event.title)}
          </h1>
          <p className="mb-5 max-w-[42ch] text-lg leading-[1.45] text-muted-foreground min-[681px]:mb-6 min-[681px]:text-[1.3125rem]">
            {content("description", event.description)}
          </p>
          <dl className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-3 [&_dt]:text-muted-foreground">
            <dt>{en ? "When" : "Когда"}</dt>
            <dd>
              <time className="font-[650]" dateTime={event.startsAt} title={eventZone(event)}>
                {time}
              </time>
              {event.format === "online" && ` (${en ? "Moscow time" : "Московское время"})`}
            </dd>
            <dt>{en ? "Where" : "Где"}</dt>
            <dd>
              <strong>{content("city", event.city)}</strong>
              <span className="block text-muted-foreground">{content("venue", event.venue)}</span>
            </dd>
          </dl>
          <div
            className="mt-5 grid grid-cols-[minmax(0,1fr)_11rem] items-start gap-3 border-t border-border pt-4 max-[359px]:grid-cols-1"
            aria-label={en ? "Event terms" : "Условия участия"}
          >
            <div className="min-w-0 text-sm leading-[1.45] [&_p]:m-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                {price !== null && <p className="text-base leading-[1.45] font-bold">{price}</p>}
                {event.theme && (
                  <p className="text-muted-foreground">
                    {en ? "Theme" : "Тема"}: {content("theme", event.theme)}
                  </p>
                )}
              </div>
              {termsTime && (
                <p className="m-0">
                  {en ? "Registration opens" : "Запись открывается"}:{" "}
                  <time dateTime={event.registrationOpensAt!}>{termsTime}</time> (
                  {event.format === "online"
                    ? en
                      ? "Moscow time"
                      : "Московское время"
                    : event.timezone}
                  )
                </p>
              )}
              {event.hallCapacity != null && (
                <p>
                  {en ? "Hall capacity" : "Вместимость зала"}: {event.hallCapacity}
                </p>
              )}
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-muted-foreground">
                  {event.format === "online"
                    ? en
                      ? "Online"
                      : "Онлайн"
                    : event.format === "hybrid"
                      ? en
                        ? "Hybrid"
                        : "Гибрид"
                      : en
                        ? "In person"
                        : "Очно"}
                </span>
                <HallAvailability
                  key={`availability-${event.id}`}
                  id={event.id}
                  initial={remaining}
                  lang={lang}
                  online={event.format === "online"}
                />
              </div>
            </div>
            <div className="flex max-w-[11rem] flex-wrap items-center gap-2 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center [&>a]:font-semibold [&>a.bg-primary]:min-w-[8.25rem]">
              {apiOrigin ? (
                <Registration
                  initial={registration}
                  key={event.id}
                  origin={apiOrigin}
                  id={event.id}
                  eventTitle={event.title}
                  lang={lang}
                  returnTo={returnTo}
                  accountPath={`/me/events/${encodeURIComponent(event.id)}${en ? "?lang=en" : ""}`}
                />
              ) : (
                <Link href={{ pathname: "/login", query: { lang, returnTo } }}>
                  {en ? "Sign in" : "Войти"}
                </Link>
              )}
            </div>
          </div>
        </section>
        <div className="relative min-h-0 max-[680px]:aspect-[3.3] max-[680px]:max-h-40">
          <EventArtwork
            theme={event.filterValues?.theme ?? event.theme}
            className="absolute inset-0 h-full w-full"
          />
        </div>
      </div>
      <section
        id="program"
        className="grid gap-y-[26px] pt-5 min-[681px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] min-[681px]:pt-[30px] min-[681px]:[&>div+div]:border-s min-[681px]:[&>div+div]:border-border min-[681px]:[&>div+div]:ps-7 [&_h2]:mt-0 [&_h2]:mb-3 min-[681px]:[&_h2]:mb-[18px] [&_h2]:font-serif [&_h2]:text-[1.375rem] [&_h2]:leading-[1.45] [&_h2]:font-medium [&_ol]:list-none [&_ol]:ps-0 [&_ol]:[counter-reset:step] [&_ol_li+li]:mt-3 [&_ol_li]:flex [&_ol_li]:items-baseline [&_ol_li]:gap-2.5 min-[681px]:[&_ol_li]:gap-3.5 [&_ol_li]:[counter-increment:step] [&_ol_li]:before:rounded-sm [&_ol_li]:before:bg-muted [&_ol_li]:before:px-2 [&_ol_li]:before:py-[3px] [&_ol_li]:before:text-base [&_ol_li]:before:leading-normal [&_ol_li]:before:font-semibold [&_ol_li]:before:text-primary [&_ol_li]:before:[content:counter(step,decimal-leading-zero)] [&_ul]:list-none [&_ul]:ps-0 [&_ul]:font-serif [&_ul]:text-[1.625rem]"
      >
        <div>
          <h2>{en ? "Program" : "Программа"}</h2>
          <ol className="text-[1.0625rem] min-[681px]:text-[1.1875rem]">
            {event.program.map((item, i) => (
              <li key={i}>{content(`program.${i}`, item)}</li>
            ))}
          </ol>
        </div>
        <div>
          <h2>{en ? "Speakers" : "Спикеры"}</h2>
          <ul>
            {event.speakers.map((name, i) => (
              <li className="min-[681px]:text-[2rem]/[1.15]" key={i}>
                {content(`speakers.${i}`, name)}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}
