import Link from "next/link";
import { PosterStrip } from "./poster-strip";
import { EventArtwork } from "./event-artwork";
import { startTime, type EventItem, type PublicLang } from "../../../app/events";

const messages = {
  ru: {
    loading: "Загрузка мероприятий…",
    unpublished: "Пока нет опубликованных мероприятий.",
    noMatches: "По заданным условиям ничего не найдено.",
    error: "Не удалось загрузить мероприятия.",
  },
  en: {
    loading: "Loading events…",
    unpublished: "No published events yet.",
    noMatches: "No events match these filters.",
    error: "Could not load events.",
  },
};

export function PosterMessage({
  state,
  lang,
}: {
  state: keyof typeof messages.ru;
  lang: PublicLang;
}) {
  return (
    <p
      role={state === "error" ? "alert" : "status"}
      className="border-s-4 border-primary bg-muted p-4 [&[role=alert]]:border-destructive [&[role=alert]]:text-destructive"
    >
      {messages[lang][state]}
    </p>
  );
}

type PosterProps = { events: EventItem[]; lang: PublicLang; langQuery: string };

function catalogArtwork(event: EventItem) {
  if ("catalogPoster" in event)
    return event.catalogPoster === "press"
      ? "Печать"
      : event.catalogPoster === "plan"
        ? "История"
        : null;
  const theme = event.filterValues?.theme ?? event.theme;
  return theme === "Печать" || theme === "История" ? theme : null;
}

function content(event: EventItem, field: "title" | "city" | "venue" | "theme", lang: PublicLang) {
  return lang === "en" && event.fallbackFields?.includes(field) ? (
    <>
      <bdi lang="ru">{event[field]}</bdi> <small>(Russian)</small>
    </>
  ) : (
    event[field]
  );
}

export function EventPosters({ events, lang, langQuery }: PosterProps) {
  const illustrated = events.filter((event, i) => {
    const theme = catalogArtwork(event);
    return (
      theme !== null &&
      ("catalogPoster" in event || events.findIndex((e) => catalogArtwork(e) === theme) === i)
    );
  });
  if (!illustrated.length && events.every((event) => "catalogPoster" in event)) return null;
  return (
    <PosterStrip
      label={lang === "en" ? "Event posters" : "Афиши мероприятий"}
      slides={(illustrated.length ? illustrated : events).slice(0, 2).map((event) => (
        <Link
          key={event.id}
          href={`/events/${event.id}${langQuery}`}
          className="event-poster flex min-h-48 min-w-0 basis-full shrink-0 snap-center flex-col justify-center gap-1 rounded-lg px-4 py-3.5 text-foreground no-underline min-[681px]:min-h-[17rem] min-[681px]:gap-2 min-[681px]:px-10"
          data-theme={catalogArtwork(event)}
        >
          <span className="w-3/5 text-[.8125rem] font-semibold min-[681px]:text-base/[1.45]">
            {new Intl.DateTimeFormat(lang, {
              day: "numeric",
              month: "long",
              timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone,
            }).format(new Date(event.startsAt))}{" "}
            · {content(event, "city", lang)}
          </span>
          <strong className="line-clamp-3 w-3/5 max-w-[11ch] font-serif text-[1.6875rem]/[1.05] font-medium min-[681px]:max-w-[22ch] min-[681px]:text-[2.75rem]">
            {content(event, "title", lang)}
          </strong>
          <time
            className="w-3/5 text-[.8125rem] font-semibold min-[681px]:[font-size:smaller]"
            dateTime={event.startsAt}
          >
            {new Intl.DateTimeFormat(lang, {
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
              timeZoneName: "shortOffset",
              timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone,
            })
              .format(new Date(event.startsAt))
              .replace("GMT", "UTC")}
          </time>
        </Link>
      ))}
    />
  );
}

export function EventSchedule({
  events,
  lang,
  langQuery,
  citySelected,
}: PosterProps & { citySelected: boolean }) {
  const days = new Map<string, Map<string, EventItem[]>>();
  for (const event of events) {
    const timeZone = event.format === "online" ? "Europe/Moscow" : event.timezone;
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" }).format(
      new Date(event.startsAt),
    );
    const cities = days.get(day) ?? new Map<string, EventItem[]>();
    const city = event.filterValues?.city ?? event.city;
    const group = cities.get(city) ?? [];
    group.push(event);
    cities.set(city, group);
    days.set(day, cities);
  }
  return (
    <div className="catalog">
      <p className="m-0 flex min-h-9 items-center text-sm text-muted-foreground min-[681px]:min-h-[52px]">
        {lang === "en" ? "Events" : "Встречи"}: {events.length}
      </p>
      {[...days]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, cities]) => (
          <section
            key={day}
            className="grid gap-3.5 border-t border-input pt-3.5 pb-6 min-[681px]:grid-cols-[9.5rem_minmax(0,1fr)] min-[681px]:gap-[30px] min-[681px]:pt-5 min-[681px]:pb-8"
          >
            <h2 className="m-0 text-[1.1875rem]/[1.45] font-bold text-primary max-[680px]:flex max-[680px]:items-baseline max-[680px]:gap-1.5 max-[680px]:py-1.5">
              <time
                dateTime={day}
                className="flex items-start max-[680px]:items-baseline max-[680px]:gap-1.5 min-[681px]:flex-col"
              >
                {new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", timeZone: "UTC" })
                  .formatToParts(new Date(`${day}T12:00:00Z`))
                  .map((part, index) =>
                    part.type === "day" ? (
                      <span
                        key={index}
                        className="font-serif text-[1.625rem]/[.95] font-medium min-[681px]:block min-[681px]:text-[5.125rem]"
                      >
                        {part.value}
                      </span>
                    ) : part.type === "month" ? (
                      <span key={index} className="max-[680px]:text-lg/[1.45]">
                        {part.value}
                      </span>
                    ) : (
                      part.value
                    ),
                  )}
              </time>
              <small className="text-sm/[1.45] font-medium text-muted-foreground capitalize max-[680px]:ms-1 min-[681px]:block">
                {new Intl.DateTimeFormat(lang, { weekday: "long", timeZone: "UTC" }).format(
                  new Date(`${day}T12:00:00Z`),
                )}
              </small>
            </h2>
            <div className="space-y-6 [&>div:last-child_li:last-child]:border-b-0">
              {[...cities].map(([city, group]) => (
                <div key={city}>
                  {!citySelected && (
                    <h3 className="text-lg/[1.45] font-bold min-[681px]:text-[1.1875rem]">
                      {content(group[0], "city", lang)}
                    </h3>
                  )}
                  <ul className="m-0 list-none p-0">
                    {group.map((event) => (
                      <li
                        key={event.id}
                        className="relative grid grid-cols-[3.5625rem_minmax(0,1fr)] items-start gap-x-2 border-b border-border py-4 max-[680px]:has-[img]:grid-cols-[3.5625rem_minmax(0,1fr)_2.75rem] has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-ring min-[681px]:grid-cols-[5.3125rem_minmax(0,1fr)_auto_6.25rem] min-[681px]:items-center min-[681px]:gap-x-5"
                      >
                        <time
                          className="text-[1.0625rem]/[1.2] font-medium tabular-nums min-[681px]:text-[1.375rem]"
                          dateTime={event.startsAt}
                        >
                          {new Intl.DateTimeFormat(lang, {
                            timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone,
                            hourCycle: "h23",
                            hour: "2-digit",
                            minute: "2-digit",
                            timeZoneName: "shortOffset",
                          })
                            .formatToParts(new Date(event.startsAt))
                            .map((part, i) =>
                              part.type === "timeZoneName" ? (
                                <small
                                  key={i}
                                  className="block text-sm leading-[1.55] font-normal text-muted-foreground"
                                >
                                  {part.value.replace("GMT", "UTC")}
                                </small>
                              ) : (
                                part.value
                              ),
                            )}
                        </time>
                        <div>
                          <h4 className="font-serif text-[1.3125rem]/[1.25] font-medium min-[681px]:text-[1.625rem]">
                            <Link
                              className="text-inherit no-underline after:absolute after:inset-0 hover:underline"
                              href={`/events/${event.id}${langQuery}`}
                            >
                              {content(event, "title", lang)}
                            </Link>
                          </h4>
                          <p className="m-0 mt-1 text-sm leading-[1.55] text-muted-foreground">
                            {content(event, "venue", lang)}
                            {event.theme && (
                              <span className="block">{content(event, "theme", lang)}</span>
                            )}
                          </p>
                        </div>
                        {event.price != null && (
                          <span className="col-start-2 text-sm/[1.45rem] font-[550] text-primary min-[681px]:col-auto min-[681px]:text-base">
                            {Number(event.price) === 0
                              ? lang === "en"
                                ? "Free"
                                : "Бесплатно"
                              : Number(event.price).toLocaleString(lang, {
                                  style: "currency",
                                  currency: "RUB",
                                  minimumFractionDigits: 0,
                                })}
                          </span>
                        )}
                        {catalogArtwork(event) && (
                          <EventArtwork
                            theme={catalogArtwork(event)}
                            className="col-start-3 row-start-1 aspect-square w-full rounded-lg min-[681px]:col-start-4 min-[681px]:h-[62px] min-[681px]:aspect-auto"
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}

export function EventCard({
  event,
  lang,
  href,
  alternate = false,
}: {
  event: EventItem;
  lang: PublicLang;
  href: string;
  alternate?: boolean;
}) {
  function content(event: EventItem, field: "title" | "city" | "venue" | "theme") {
    return lang === "en" && event.fallbackFields?.includes(field) ? (
      <>
        <bdi lang="ru">{event[field]}</bdi> <small>(Russian)</small>
      </>
    ) : (
      event[field]
    );
  }

  return (
    <div className="relative flex min-w-0 flex-1 flex-col has-[a:focus-visible]:outline-3 has-[a:focus-visible]:outline-ring has-[a:focus-visible]:outline-offset-3">
      <div
        className={
          alternate
            ? "flex-1 bg-muted text-foreground"
            : "flex-1 bg-primary text-primary-foreground"
        }
      >
        <div
          data-theme={event.filterValues?.theme ?? event.theme}
          aria-hidden="true"
          className="flex min-h-48 items-end p-4 [@media(max-width:44rem)]:min-h-36
            bg-[repeating-linear-gradient(120deg,transparent_0_1.2rem,currentColor_1.2rem_calc(1.2rem_+_1px),transparent_calc(1.2rem_+_1px)_2.4rem)]
            data-[theme=Печать]:[background:#ff8060_url('../features/event-poster/ui/press.svg')_center/cover_no-repeat]
            data-[theme=История]:[background:#dce7d7_url('../features/event-poster/ui/plan.svg')_center/cover_no-repeat]"
        >
          <b className="bg-background px-[.3em] py-[.2em] font-[family-name:Georgia,serif] text-[3rem]/none font-normal text-foreground [@media(max-width:44rem)]:text-[2.5rem]">
            {new Intl.DateTimeFormat(lang, {
              day: "numeric",
              month: "short",
              timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone,
            }).format(new Date(event.startsAt))}
          </b>
        </div>
        <h2 className="m-0 px-4 pt-3.5 pb-4.5 font-[family-name:Georgia,serif] text-[2rem]/[1.12] font-normal wrap-anywhere [@media(max-width:44rem)]:text-[1.75rem]">
          <Link
            className="text-inherit no-underline after:absolute after:inset-0 after:content-[''] [&:hover]:underline"
            href={href}
          >
            {content(event, "title")}
          </Link>
        </h2>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border py-3">
        <time dateTime={event.startsAt}>{startTime(event, lang)}</time>
        {event.format === "online" && (
          <small>{lang === "en" ? "Moscow time" : "Московское время"}</small>
        )}
        {event.theme && <small>{content(event, "theme")}</small>}
      </div>
      {(event.city || event.venue) && (
        <p className="m-0 mt-2 text-muted-foreground">
          {event.city && content(event, "city")}
          {event.city && event.venue && " · "}
          {event.venue && content(event, "venue")}
        </p>
      )}
    </div>
  );
}
