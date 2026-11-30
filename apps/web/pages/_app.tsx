import type { AppProps } from "next/app";
import Head from "next/head";
import Link from "next/link";
import "../app/globals.css";

export default function App({ Component, pageProps }: AppProps) {
  return <>
    <Head><title>EventHub | Мероприятия</title></Head>
    <header><Link href="/">EventHub</Link><nav><Link href="/me/events">Мои мероприятия</Link></nav></header>
    <Component {...pageProps} />
  </>;
}
