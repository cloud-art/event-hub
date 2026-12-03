import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  const langs = request.nextUrl.searchParams.getAll("lang");
  headers.set("x-eventhub-catalog-lang", langs.length === 1 && langs[0] === "en" ? "en" : "ru");
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/" };
