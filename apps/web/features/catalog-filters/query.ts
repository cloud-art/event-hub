import {
  createLoader,
  createParser,
  createSerializer,
  parseAsString,
  parseAsStringLiteral,
} from "nuqs/server";
import { isCalendarDate } from "../../lib/calendar-date.ts";

const text = parseAsString.withDefault("");
const date = createParser({
  parse: (value) => (isCalendarDate(value) ? value : null),
  serialize: (value) => value,
}).withDefault("");
export const catalogFilters = {
  q: text,
  city: text,
  from: date,
  to: date,
  theme: text,
  seats: parseAsStringLiteral(["1"] as const),
};
export const readCatalogFilters = createLoader(catalogFilters);
export const catalogQuery = createSerializer(catalogFilters);
