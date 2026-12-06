import type { GetServerSidePropsContext } from "next";
import { AccountEvents } from "../../../features/account-events/ui/account-events";
import { publicLang, type PublicLang } from "../../../app/events";
import { accountApiOrigin } from "../../../lib/account-api-origin";
import { headerSession } from "../../../lib/server-session";

export async function getServerSideProps({
  params,
  query,
  req,
  res,
  resolvedUrl,
}: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const path = params?.path ?? [];
  if (!Array.isArray(path) || path.length > 1 || (path.length && !/^[a-z0-9-]+$/.test(path[0])))
    return { notFound: true };
  return {
    props: {
      headerSession: await headerSession(req.headers.host, req.cookies["__Host-eventhub"]),
      id: path[0] ?? null,
      origin: accountApiOrigin(req.headers.host),
      lang: publicLang(query.lang),
      resolvedUrl,
    },
  };
}

export default function Page(props: {
  id: string | null;
  origin: string | null;
  lang: PublicLang;
  resolvedUrl: string;
}) {
  return <AccountEvents key={props.id ?? ""} {...props} />;
}
