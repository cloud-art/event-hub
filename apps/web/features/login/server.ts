import type { GetServerSidePropsContext } from "next";
import { publicLang, type PublicLang } from "../../app/events";
import { cardReturnPath } from "./model/return-path";
import { accountApiOrigin } from "../../lib/account-api-origin";

export function loginProps({ query, req, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const lang: PublicLang = publicLang(query.lang);
  const target = new URL(cardReturnPath(query.returnTo), "https://eventhub.invalid");
  if (lang === "en" && !target.searchParams.has("lang")) target.searchParams.set("lang", lang);
  return { props: {
    apiOrigin: accountApiOrigin(req.headers.host),
    returnPath: target.pathname + target.search + target.hash,
    lang, resolvedUrl,
  } };
}
