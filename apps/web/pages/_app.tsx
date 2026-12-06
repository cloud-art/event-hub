import type { AppProps } from "next/app";
import Head from "next/head";
import { useEffect } from "react";
import { SiteHeader } from "../features/navigation";
import "../app/globals.css";

export default function App({ Component, pageProps }: AppProps) {
  const en = pageProps.lang === "en";
  useEffect(() => {
    document.documentElement.lang = en ? "en" : "ru";
  }, [en]);
  const switchUrl = pageProps.lang && new URL(pageProps.resolvedUrl, "https://eventhub.invalid");
  if (switchUrl) switchUrl.searchParams.set("lang", en ? "ru" : "en");
  return (
    <>
      <Head>
        <title>{en ? "EventHub | Events" : "EventHub | Мероприятия"}</title>
      </Head>
      <SiteHeader
        initialSession={pageProps.headerSession}
        origin={pageProps.origin ?? pageProps.apiOrigin ?? null}
        lang={en ? "en" : "ru"}
        languageSwitch={
          switchUrl && (
            <a
              href={switchUrl.pathname + switchUrl.search}
              lang={en ? "ru" : "en"}
              hrefLang={en ? "ru" : "en"}
              onClick={(e) => {
                e.currentTarget.hash = window.location.hash;
              }}
            >
              {en ? "Русский" : "English"}
            </a>
          )
        }
      />
      <Component {...pageProps} />
      <footer className="site-footer">EventHub</footer>
    </>
  );
}
