import { catalog, publicLang } from "../../events";
import { readCatalogFilters, catalogQuery } from "../../../features/catalog-filters/query";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const filters = new URLSearchParams(catalogQuery(readCatalogFilters(query)));
  const events = await catalog(Object.fromEntries(filters), publicLang(query.get("lang")));
  return Response.json(events, {
    status: events === null ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
