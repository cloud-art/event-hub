import type { GetServerSidePropsContext } from "next";
import { detail, publicLang, type PublicLang } from "../../app/events";
import { eventStamp } from "../../lib/event-stamp";
import { cardReturnPath } from "./model/return-path";
import { accountApiOrigin } from "../../lib/account-api-origin";
import { headerSession } from "../../lib/server-session";

export async function loginProps({ query, req, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const lang: PublicLang = publicLang(query.lang);
  const target = new URL(cardReturnPath(query.returnTo), "https://eventhub.invalid");
  if (lang === "en" && !target.searchParams.has("lang")) target.searchParams.set("lang", lang);
  const id = /^\/events\/([a-z0-9-]+)\/?$/.exec(target.pathname)?.[1];
  const event = id ? await detail(id, lang).catch(() => null) : null;
  return {
    props: {
      headerSession: await headerSession(req.headers.host, req.cookies["__Host-eventhub"]),
      event:
        event && typeof event === "object"
          ? {
              title: event.title,
              city: event.city,
              venue: event.venue,
              time: eventStamp(
                event.startsAt,
                event.format === "online" ? "Europe/Moscow" : event.timezone,
                lang,
              ),
              theme: event.filterValues?.theme ?? event.theme ?? "",
              fallbackFields: event.fallbackFields ?? [],
            }
          : null,
      apiOrigin: accountApiOrigin(req.headers.host),
      recoveryEnabled: !!recoveryPaths(),
      returnPath: target.pathname + target.search + target.hash,
      lang,
      resolvedUrl,
    },
  };
}

// Пути включает окружение только после публикации обеих операций Symfony.
export function recoveryPaths() {
  const request = process.env.ACCOUNT_RECOVERY_REQUEST_PATH;
  const reset = process.env.ACCOUNT_RECOVERY_RESET_PATH;
  const path = /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/;
  return request && reset && request !== reset && path.test(request) && path.test(reset)
    ? { request, reset }
    : null;
}
