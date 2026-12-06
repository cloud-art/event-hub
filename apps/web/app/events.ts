import {
  getAvailability,
  getPublicEvent,
  listPublicEvents,
} from "../lib/generated/clients/index.ts";
import { eventZone } from "../lib/event-stamp.ts";
import { decimalPrice, isPublicCatalog, isPublicEvent } from "../lib/public-event.ts";
import type {
  PublicEvent as EventItem,
  GetPublicEventQueryParams,
  ListPublicEventsQueryParams,
} from "../lib/generated/types/index.ts";
export type { EventItem };
export type PublicLang = NonNullable<GetPublicEventQueryParams["lang"]>;
export function publicLang(value: unknown): PublicLang {
  return value === "en" ? "en" : "ru";
}

function serverConfig() {
  return {
    baseURL: `${process.env.API_BASE_URL}/api/v1`,
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  } as const;
}

export async function catalog(
  params?: ListPublicEventsQueryParams,
  lang: PublicLang = "ru",
): Promise<EventItem[] | null> {
  const response = await listPublicEvents(
    { ...params, lang: lang === "en" ? lang : undefined },
    serverConfig(),
  ).catch(() => null);
  const data = response?.ok ? await response.json().catch(() => null) : null;
  return isPublicCatalog(data) ? data : null;
}

export async function detail(
  id: string,
  lang: PublicLang = "ru",
): Promise<EventItem | null | "missing" | "gone"> {
  const response = await getPublicEvent(
    encodeURIComponent(id),
    lang === "en" ? { lang } : undefined,
    serverConfig(),
  ).catch(() => null);
  if (response?.status === 404) return "missing";
  if (response?.status === 410) return "gone";
  const data = response?.ok ? await response.json().catch(() => null) : null;
  return isPublicEvent(data) ? data : null;
}

export async function availability(id: string) {
  const response = await getAvailability(encodeURIComponent(id), serverConfig()).catch(() => null);
  if (!response?.ok) return { status: response?.status ?? 503, remaining: null };
  const data = await response.json().catch(() => null);
  const value = data?.remaining;
  return {
    status: 200,
    remaining:
      typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null,
  };
}

export function startTime(event: EventItem, lang: PublicLang = "ru") {
  return eventTime(event, event.startsAt, lang);
}

export function eventTime(event: EventItem, value: string, lang: PublicLang = "ru") {
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", {
    timeZone: eventZone(event),
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(value));
}

export function publicPrice(
  value: EventItem["price"],
  lang: PublicLang,
  display: "detail" | "schedule" = "detail",
) {
  if (typeof value !== "string" || !decimalPrice.test(value)) return null;
  if (!/[1-9]/.test(value)) return lang === "en" ? "Free" : "Бесплатно";
  const amount = new Intl.NumberFormat(lang === "en" ? "en-GB" : "ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: display === "schedule" ? 0 : 2,
  }).format(value as `${number}`);
  return display === "schedule" ? amount : `${lang === "en" ? "Price" : "Стоимость"}: ${amount}`;
}
