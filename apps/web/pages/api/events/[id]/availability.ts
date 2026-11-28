import type { NextApiRequest, NextApiResponse } from "next";
import { availability } from "../../../../app/events";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") return res.setHeader("Allow", "GET").status(405).end();
  if (typeof req.query.id !== "string") return res.status(404).end();
  const { status, remaining } = await availability(req.query.id);
  return res.status(status).json({ remaining });
}
