import type { GetServerSidePropsContext } from "next";
import { cardReturnPath } from "./model/return-path";

export function loginProps({ query, res }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  return { props: {
    apiOrigin: /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null,
    returnPath: cardReturnPath(query.returnTo),
  } };
}
