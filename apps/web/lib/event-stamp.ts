export function eventZone(event: { format?: string | null; timezone: string }) {
  return event.format === "online" ? "Europe/Moscow" : event.timezone;
}

export function eventStamp(
  instant: string,
  timeZone: string,
  lang: "ru" | "en",
  separator: ", " | " · " = ", ",
) {
  const date = new Date(instant);
  const locale = lang === "en" ? "en-GB" : "ru-RU";
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone }).format(
    date,
  );
  const year = new Intl.DateTimeFormat(locale, { year: "numeric", timeZone })
    .formatToParts(date)
    .find((p) => p.type === "year")!.value;
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(date);
  const offset = new Intl.DateTimeFormat("en", { timeZoneName: "shortOffset", timeZone })
    .formatToParts(date)
    .find((p) => p.type === "timeZoneName")!.value;
  return `${day} ${year}${separator}${clock} ${offset.replace("GMT", "UTC")}`;
}
