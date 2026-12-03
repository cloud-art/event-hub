import Link from "next/link";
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

export function PosterMessage({ state, lang }: { state: keyof typeof messages.ru; lang: PublicLang }) {
  return <p role={state === "error" ? "alert" : "status"}
    className="border-s-4 border-primary bg-muted p-4 [&[role=alert]]:border-destructive [&[role=alert]]:text-destructive">
    {messages[lang][state]}
  </p>;
}

export function EventPosters({ events, lang, langQuery }: {
  events: EventItem[]; lang: PublicLang; langQuery: string;
}) {
  return <ul className="catalog grid list-none grid-cols-2 gap-7 border-0 p-0 [@media(max-width:44rem)]:grid-cols-1 [@media(max-width:44rem)]:gap-6">
    {events.map((event, index) => <li key={event.id} className="flex min-w-0 flex-col gap-0 border-0 p-0">
      <EventCard event={event} lang={lang} href={`/events/${event.id}${langQuery}`} alternate={index % 2 === 1} />
    </li>)}
  </ul>;
}

export function EventCard({ event, lang, href, alternate = false }: {
  event: EventItem; lang: PublicLang; href: string; alternate?: boolean;
}) {
  function content(event: EventItem, field: "title" | "city" | "venue" | "theme") {
    return lang === "en" && event.fallbackFields?.includes(field)
      ? <><bdi lang="ru">{event[field]}</bdi> <small>(Russian)</small></> : event[field];
  }

  return <div className="relative flex min-w-0 flex-1 flex-col has-[a:focus-visible]:outline-3 has-[a:focus-visible]:outline-ring has-[a:focus-visible]:outline-offset-3">
      <div className={alternate ? "flex-1 bg-muted text-foreground" : "flex-1 bg-primary text-primary-foreground"}>
        <div data-theme={event.filterValues?.theme ?? event.theme} aria-hidden="true"
          className="flex min-h-48 items-end p-4 [@media(max-width:44rem)]:min-h-36
            bg-[repeating-linear-gradient(120deg,transparent_0_1.2rem,currentColor_1.2rem_calc(1.2rem_+_1px),transparent_calc(1.2rem_+_1px)_2.4rem)]
            data-[theme=Печать]:[background:#ff8060_url('../features/event-poster/ui/press.svg')_center/cover_no-repeat]
            data-[theme=История]:[background:#dce7d7_url('../features/event-poster/ui/plan.svg')_center/cover_no-repeat]">
          <b className="bg-background px-[.3em] py-[.2em] font-[family-name:Georgia,serif] text-[3rem]/none font-normal text-foreground [@media(max-width:44rem)]:text-[2.5rem]">{new Intl.DateTimeFormat(lang, {
            day: "numeric", month: "short", timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone,
          }).format(new Date(event.startsAt))}</b>
        </div>
        <h2 className="m-0 px-4 pt-3.5 pb-4.5 font-[family-name:Georgia,serif] text-[2rem]/[1.12] font-normal wrap-anywhere [@media(max-width:44rem)]:text-[1.75rem]">
          <Link className="text-inherit no-underline after:absolute after:inset-0 after:content-[''] [&:hover]:underline"
            href={href}>{content(event, "title")}</Link>
        </h2>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border py-3">
        <time dateTime={event.startsAt}>{startTime(event, lang)}</time>
        {event.format === "online" && <small>{lang === "en" ? "Moscow time" : "Московское время"}</small>}
        {event.theme && <small>{content(event, "theme")}</small>}
      </div>
      {(event.city || event.venue) && <p className="m-0 mt-2 text-muted-foreground">
        {event.city && content(event, "city")}{event.city && event.venue && " · "}{event.venue && content(event, "venue")}
      </p>}
    </div>;
}
