import { getAvailability, getPublicEvent, listPublicEvents } from "../lib/generated/clients/index.ts";
import type { PublicEvent as EventItem, GetPublicEventQueryParams, ListPublicEventsQueryParams } from "../lib/generated/types/index.ts";
export type { EventItem };
export type PublicLang = NonNullable<GetPublicEventQueryParams["lang"]>;
export function publicLang(value: unknown): PublicLang {
  return value === "en" ? "en" : "ru";
}

function serverConfig() {
  return { baseURL: `${process.env.API_BASE_URL}/api/v1`, cache: "no-store", signal: AbortSignal.timeout(5000) } as const;
}

export async function catalog(params?: ListPublicEventsQueryParams, lang: PublicLang = "ru"): Promise<EventItem[] | null> {
  const response = await listPublicEvents({ ...params, lang: lang === "en" ? lang : undefined }, serverConfig()).catch(() => null);
  const data = response?.ok ? await response.json().catch(() => null) : null;
  return Array.isArray(data) ? data : null;
}

export async function detail(id: string, lang: PublicLang = "ru"): Promise<EventItem | null | "missing" | "gone"> {
  const response = await getPublicEvent(encodeURIComponent(id), lang === "en" ? { lang } : undefined, serverConfig()).catch(() => null);
  if (response?.status === 404) return "missing";
  if (response?.status === 410) return "gone";
  return response?.ok ? response.json() : null;
}

export async function availability(id: string) {
  const response = await getAvailability(encodeURIComponent(id), serverConfig()).catch(() => null);
  if (!response?.ok) return { status: response?.status ?? 503, remaining: null };
  const data = await response.json().catch(() => null);
  const value = data?.remaining;
  return { status: 200, remaining: typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null };
}

export function startTime(event: EventItem, lang: PublicLang = "ru") {
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", {
    timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone, dateStyle: "long", timeStyle: "short",
  }).format(new Date(event.startsAt));
}

export function eventTime(event: EventItem, value: string, lang: PublicLang = "ru") {
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", {
    timeZone: event.format === "online" ? "Europe/Moscow" : event.timezone, dateStyle: "long", timeStyle: "short",
  }).format(new Date(value));
}
