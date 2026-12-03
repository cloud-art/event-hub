export type PublicLang = "ru" | "en";
export function publicLang(value: unknown): PublicLang {
  return value === "en" ? "en" : "ru";
}

export type EventItem = {
  id: string; title: string; city: string; venue: string; description: string;
  startsAt: string; timezone: string; program: string[]; speakers: string[];
  hallCapacity?: number | null; theme?: string | null;
  format?: "online" | "onsite" | "hybrid"; fallbackFields?: string[];
  filterValues?: { city: string; theme?: string | null };
};

async function read(path: string) {
  return fetch(`${process.env.API_BASE_URL}/api/v1/events${path}`, {
    cache: "no-store", signal: AbortSignal.timeout(5000),
  }).catch(() => null);
}

export async function catalog(params?: URLSearchParams, lang: PublicLang = "ru"): Promise<EventItem[] | null> {
  const query = new URLSearchParams(params);
  if (lang === "en") query.set("lang", lang);
  const response = await read(query.size ? `?${query}` : "");
  const data = response?.ok ? await response.json().catch(() => null) : null;
  return Array.isArray(data) ? data : null;
}

export async function detail(id: string, lang: PublicLang = "ru"): Promise<EventItem | null | "missing" | "gone"> {
  const response = await read(`/${encodeURIComponent(id)}${lang === "en" ? "?lang=en" : ""}`);
  if (response?.status === 404) return "missing";
  if (response?.status === 410) return "gone";
  return response?.ok ? response.json() : null;
}

export async function availability(id: string) {
  const response = await read(`/${encodeURIComponent(id)}/availability`);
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
