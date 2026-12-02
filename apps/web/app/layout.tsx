import type { ReactNode } from "react";
import "./globals.css";
import Link from "next/link";

export const metadata = { title: "EventHub | Мероприятия" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="ru"><body>
    <header><Link href="/">EventHub</Link><nav className="flex flex-wrap gap-x-4"><Link href="/me/events">Мои мероприятия</Link>
      <Link href="/organizer/events">Кабинет организатора</Link></nav></header>
    {children}
  </body></html>;
}
