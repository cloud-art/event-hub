import type { ReactNode } from "react";
import "./globals.css";
import { SiteHeader } from "../features/navigation";
import { CatalogLanguage } from "../features/navigation/ui/catalog-language";
import { headers, cookies } from "next/headers";
import { headerSession } from "../lib/server-session";
import { publicLang } from "./events";
import { accountApiOrigin } from "../lib/account-api-origin";

export async function generateMetadata() {
  const en = (await headers()).get("x-eventhub-catalog-lang") === "en";
  const title = `EventHub | ${en ? "Events" : "Мероприятия"}`;
  const description = en
    ? "Explore the events in this EventHub selection."
    : "Мероприятия в этой подборке EventHub.";
  return {
    title,
    description,
    openGraph: { title, description, type: "website", locale: en ? "en_GB" : "ru_RU" },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const request = await headers();
  const lang = publicLang(request.get("x-eventhub-catalog-lang"));
  return (
    <html lang={lang} data-eventhub-theme="">
      <body>
        <SiteHeader
          lang={lang}
          initialSession={await headerSession(
            request.get("host") ?? undefined,
            (await cookies()).get("__Host-eventhub")?.value,
          )}
          origin={accountApiOrigin(request.get("host") ?? undefined)}
          languageSwitch={<CatalogLanguage en={lang === "en"} />}
        />
        {children}
        <footer className="site-footer">EventHub</footer>
      </body>
    </html>
  );
}
