import { createLoader, createSerializer, parseAsString, parseAsStringLiteral } from "nuqs/server";

const text = parseAsString.withDefault("");
export const catalogFilters = {
  q: text,
  city: text,
  from: text,
  to: text,
  theme: text,
  seats: parseAsStringLiteral(["1"] as const),
};
export const readCatalogFilters = createLoader(catalogFilters);
export const catalogQuery = createSerializer(catalogFilters);
