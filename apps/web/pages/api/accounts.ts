import type { NextApiRequest, NextApiResponse } from "next";
import { createAccount } from "@/lib/generated/clients";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.setHeader("Allow", "POST").status(405).end();
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    return res.status(415).end();
  const { email, password, lang, returnTo } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string") return res.status(400).end();
  try {
    const response = await createAccount(
      { email, password, lang, returnTo },
      {
        baseURL: `${process.env.API_BASE_URL}/api/v1`,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    return res.status(response.status).end();
  } catch {
    return res.status(503).end();
  }
}
