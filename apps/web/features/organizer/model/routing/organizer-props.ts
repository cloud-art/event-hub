import type { GetServerSidePropsContext } from "next";
import { publicLang } from "../../../../app/events";
import { accountApiOrigin } from "../../../../lib/account-api-origin";

export function organizerProps({ query, req, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  return {
    props: {
      origin: accountApiOrigin(req.headers.host),
      lang: publicLang(query.lang),
      resolvedUrl,
    },
  };
}
