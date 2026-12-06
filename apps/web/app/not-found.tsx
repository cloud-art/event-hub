import Link from "next/link";
import { headers } from "next/headers";

export default async function NotFound() {
  const en = (await headers()).get("x-eventhub-catalog-lang") === "en";
  return (
    <main>
      <h1>{en ? "Page not found" : "Страница не найдена"}</h1>
      <Link href={`/?lang=${en ? "en" : "ru"}`}>{en ? "All events" : "Все мероприятия"}</Link>
    </main>
  );
}
