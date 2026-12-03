import type { ReactNode } from "react";
import "./globals.css";
import { SiteHeader } from "../features/navigation";
import { headers } from "next/headers";
import { publicLang } from "./events";

export async function generateMetadata() {
  const en = (await headers()).get("x-eventhub-catalog-lang") === "en";
  return { title: `EventHub | ${en ? "Events" : "Мероприятия"}` };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const lang = publicLang((await headers()).get("x-eventhub-catalog-lang"));
  return <html lang={lang} data-eventhub-theme=""><body>
    <SiteHeader lang={lang} />
    {children}
  </body></html>;
}
