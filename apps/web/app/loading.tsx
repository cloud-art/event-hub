import { headers } from "next/headers";

export default async function Loading() {
  const en = (await headers()).get("x-eventhub-catalog-lang") === "en";
  return <main><p role="status">{en ? "Loading events…" : "Загрузка мероприятий…"}</p></main>;
}
