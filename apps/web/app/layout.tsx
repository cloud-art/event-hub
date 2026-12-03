import type { ReactNode } from "react";
import "./globals.css";
import Link from "next/link";
import { headers } from "next/headers";
import { publicLang } from "./events";

export async function generateMetadata() {
  const en = (await headers()).get("x-eventhub-catalog-lang") === "en";
  return { title: `EventHub | ${en ? "Events" : "Мероприятия"}` };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const lang = publicLang((await headers()).get("x-eventhub-catalog-lang"));
  const en = lang === "en";
  return <html lang={lang}><body>
    <header><a href={en ? "/?lang=en" : "/"}>EventHub</a><nav className="flex flex-wrap gap-x-4"><Link href="/me/events">{en ? "My events" : "Мои мероприятия"}</Link>
      <Link href="/organizer/events">{en ? "Organizer dashboard" : "Кабинет организатора"}</Link></nav></header>
    {children}
  </body></html>;
}
