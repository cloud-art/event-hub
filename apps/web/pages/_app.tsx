import type { AppProps } from "next/app";
import Head from "next/head";
import Link from "next/link";
import { useEffect } from "react";
import "../app/globals.css";

export default function App({ Component, pageProps }: AppProps) {
  const en = pageProps.lang === "en";
  useEffect(() => { document.documentElement.lang = en ? "en" : "ru"; }, [en]);
  const switchUrl = pageProps.lang && new URL(pageProps.resolvedUrl, "https://eventhub.invalid");
  if (switchUrl) switchUrl.searchParams.set("lang", en ? "ru" : "en");
  return <>
    <Head><title>{en ? "EventHub | Events" : "EventHub | Мероприятия"}</title></Head>
    <header><Link href={en ? "/?lang=en" : "/"}>EventHub</Link><nav className="flex flex-wrap gap-x-4">
      <Link href="/me/events">{en ? "My events" : "Мои мероприятия"}</Link>
      <Link href="/organizer/events">{en ? "Organizer dashboard" : "Кабинет организатора"}</Link>
      {switchUrl && <a href={switchUrl.pathname + switchUrl.search} lang={en ? "ru" : "en"} hrefLang={en ? "ru" : "en"}
        onClick={e => { e.currentTarget.hash = window.location.hash; }}>{en ? "Русский" : "English"}</a>}</nav></header>
    <Component {...pageProps} />
  </>;
}
