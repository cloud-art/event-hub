import type { GetServerSidePropsContext } from "next";
import { publicLang } from "../../../../app/events";

export function organizerProps({ query, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  return { props: { origin: /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null,
    lang: publicLang(query.lang), resolvedUrl } };
}
