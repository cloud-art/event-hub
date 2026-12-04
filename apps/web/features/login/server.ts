import type { GetServerSidePropsContext } from "next";
import { publicLang, type PublicLang } from "../../app/events";
import { cardReturnPath } from "./model/return-path";

export function loginProps({ query, res }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  const lang: PublicLang = publicLang(query.lang);
  const returnPath = cardReturnPath(query.returnTo);
  return { props: {
    apiOrigin: /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null,
    returnPath: lang === "en" && !returnPath.includes("?lang=")
      ? `${returnPath}${returnPath.includes("?") ? "&" : "?"}lang=en` : returnPath,
    lang,
  } };
}
