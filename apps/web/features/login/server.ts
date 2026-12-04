import type { GetServerSidePropsContext } from "next";
import { publicLang, type PublicLang } from "../../app/events";
import { cardReturnPath } from "./model/return-path";

export function loginProps({ query, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  const lang: PublicLang = publicLang(query.lang);
  const target = new URL(cardReturnPath(query.returnTo), "https://eventhub.invalid");
  if (lang === "en" && !target.searchParams.has("lang")) target.searchParams.set("lang", lang);
  return { props: {
    apiOrigin: /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null,
    returnPath: target.pathname + target.search + target.hash,
    lang, resolvedUrl,
  } };
}
