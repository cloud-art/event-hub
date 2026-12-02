import type { AppProps } from "next/app";
import Head from "next/head";
import Link from "next/link";
import "../app/globals.css";

export default function App({ Component, pageProps }: AppProps) {
  return <>
    <Head><title>EventHub | Мероприятия</title></Head>
    <header><Link href="/">EventHub</Link><nav className="flex flex-wrap gap-x-4"><Link href="/me/events">Мои мероприятия</Link>
      <Link href="/organizer/events">Кабинет организатора</Link></nav></header>
    <Component {...pageProps} />
  </>;
}
