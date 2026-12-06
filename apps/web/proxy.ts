import { NextResponse, type NextRequest } from "next/server";
import { catalogFilters, readCatalogFilters } from "./features/catalog-filters/query";

export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  const legacy = /^\/(en|ru)(\/events\/[a-z0-9-]+)\/?$/.exec(url.pathname);
  if (legacy) {
    url.pathname = legacy[2];
    url.searchParams.set("lang", legacy[1]);
    return NextResponse.redirect(url);
  }
  if (url.pathname === "/") {
    const filters = readCatalogFilters(url.searchParams);
    let canonical = !url.searchParams.has("sort");
    url.searchParams.delete("sort");
    for (const key of Object.keys(catalogFilters) as (keyof typeof catalogFilters)[]) {
      if (url.searchParams.has(key) && !filters[key]) {
        url.searchParams.delete(key);
        canonical = false;
      }
    }
    if (!canonical) return NextResponse.redirect(url);
  }
  const headers = new Headers(request.headers);
  const langs = request.nextUrl.searchParams.getAll("lang");
  headers.set("x-eventhub-catalog-lang", langs.length === 1 && langs[0] === "en" ? "en" : "ru");
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/", "/((?!api(?:/|$)|_next(?:/|$)|.*\\.[^/]+$).*)"] };
