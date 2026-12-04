import type { ReactNode } from "react";
import "./globals.css";
import { SiteHeader } from "../features/navigation";
import { headers } from "next/headers";
import { publicLang } from "./events";

export async function generateMetadata() {
  const en = (await headers()).get("x-eventhub-catalog-lang") === "en";
  const title = `EventHub | ${en ? "Events" : "Мероприятия"}`;
  const description = en ? "Explore the events in this EventHub selection." : "Мероприятия в этой подборке EventHub.";
  return { title, description, openGraph: { title, description, type: "website", locale: en ? "en_GB" : "ru_RU" } };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const lang = publicLang((await headers()).get("x-eventhub-catalog-lang"));
  return <html lang={lang} data-eventhub-theme=""><body>
    <SiteHeader lang={lang} />
    {children}
  </body></html>;
}
