import type { GetServerSidePropsContext } from "next";
import { publicLang } from "../../../../app/events";
import { accountApiOrigin } from "../../../../lib/account-api-origin";
import { headerSession } from "../../../../lib/server-session";

export async function organizerProps({ query, req, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  return {
    props: {
      headerSession: await headerSession(req.headers.host, req.cookies["__Host-eventhub"]),
      origin: accountApiOrigin(req.headers.host),
      lang: publicLang(query.lang),
      resolvedUrl,
    },
  };
}
