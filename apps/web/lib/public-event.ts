import type { PublicEvent } from "./generated/types/PublicEvent.ts";
import { isCalendarDate } from "./calendar-date.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const instant = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value) &&
  isCalendarDate(value.slice(0, 10)) &&
  Number.isFinite(Date.parse(value));

export const decimalPrice = /^\d+(?:\.\d{1,2}0*)?$/;

export function isPublicEvent(value: unknown): value is PublicEvent {
  if (!isRecord(value) || typeof value.timezone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value.timezone });
  } catch {
    return false;
  }
  const filters = value.filterValues;
  return (
    ["id", "title", "description", "city", "venue"].every(
      (key) => typeof value[key] === "string",
    ) &&
    instant(value.startsAt) &&
    strings(value.program) &&
    strings(value.speakers) &&
    (value.fallbackFields === undefined || strings(value.fallbackFields)) &&
    (filters === undefined ||
      (isRecord(filters) &&
        typeof filters.city === "string" &&
        (filters.theme == null || typeof filters.theme === "string"))) &&
    (value.registrationOpensAt == null || instant(value.registrationOpensAt)) &&
    (value.price == null || (typeof value.price === "string" && decimalPrice.test(value.price))) &&
    (value.theme == null || typeof value.theme === "string") &&
    (value.format == null ||
      value.format === "online" ||
      value.format === "onsite" ||
      value.format === "hybrid") &&
    (value.catalogPoster == null ||
      value.catalogPoster === "press" ||
      value.catalogPoster === "plan") &&
    (value.hallCapacity == null ||
      (typeof value.hallCapacity === "number" &&
        Number.isSafeInteger(value.hallCapacity) &&
        value.hallCapacity >= 0))
  );
}

export function isPublicCatalog(value: unknown): value is PublicEvent[] {
  return Array.isArray(value) && value.every(isPublicEvent);
}
