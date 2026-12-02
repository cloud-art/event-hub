import type { GetServerSidePropsContext } from "next";

export function organizerProps({ res }: GetServerSidePropsContext) {
  res.setHeader("Cache-Control", "private, no-store");
  const origin = process.env.ACCOUNT_API_ORIGIN ?? "";
  return { props: { origin: /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(origin) ? origin : null } };
}
