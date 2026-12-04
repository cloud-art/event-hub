import type { GetServerSidePropsContext } from "next";
import { AccountEvents } from "../../../features/account-events/ui/account-events";
import { publicLang, type PublicLang } from "../../../app/events";

export function getServerSideProps({ params, query, res, resolvedUrl }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const path = params?.path ?? [];
  if (!Array.isArray(path) || path.length > 1 || (path.length && !/^[a-z0-9-]+$/.test(path[0]))) return { notFound: true };
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  return { props: { id: path[0] ?? null, origin: /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null,
    lang: publicLang(query.lang), resolvedUrl } };
}

export default function Page(props: { id: string | null; origin: string | null; lang: PublicLang; resolvedUrl: string }) {
  return <AccountEvents key={props.id ?? ""} {...props} />;
}
