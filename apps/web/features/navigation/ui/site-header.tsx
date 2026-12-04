"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { getSessionNavigation } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { cardReturnPath } from "../../login/model/return-path";

type SiteHeaderProps = {
  lang: "ru" | "en";
  origin: string | null;
  languageSwitch?: ReactNode;
};

export function SiteHeader({ lang, origin, languageSwitch }: SiteHeaderProps) {
  const en = lang === "en";
  const [session, setSession] = useState<"unknown" | "guest" | "member" | "staff">("unknown");
  useEffect(() => {
    let active: AbortController | undefined;
    async function refresh() {
      active?.abort();
      setSession("unknown");
      if (!origin || document.hidden) return;
      const request = active = new AbortController();
      try {
        const response = await getSessionNavigation(browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(10000)])));
        const state = response.ok ? ((await response.json()).organizer ? "staff" : "member")
          : response.status === 401 ? "guest" : "unknown";
        if (!request.signal.aborted) setSession(state);
      } catch { /* Публичная страница остаётся доступной без личных ссылок. */ }
    }
    void refresh();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", restore);
    return () => { active?.abort(); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("pageshow", restore); };
  }, [origin]);
  return (
    <header className="flex min-h-[4.375rem] flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-background px-[max(1.25rem,calc((100%_-_60rem)/2))] py-4 [&_a]:no-underline [&_a:hover]:text-primary-hover! [&_a:hover]:underline!">
      <a className="font-[Georgia,serif] text-2xl/[1.55] font-[750] text-foreground!" href={en ? "/?lang=en" : "/"}>EventHub</a>
      <nav className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 [&_a]:py-2 [&_a]:text-base/[1.55] [&_a]:font-semibold [&_a]:wrap-anywhere [&_a]:text-primary">
        {session === "guest" && <a href={`/login?${new URLSearchParams({ lang, returnTo: cardReturnPath(location.pathname + location.search + location.hash) })}`}>{en ? "Sign in" : "Войти"}</a>}
        {(session === "member" || session === "staff") && <Link href={en ? "/me/events?lang=en" : "/me/events"}>{en ? "My events" : "Мои мероприятия"}</Link>}
        {session === "staff" && <Link href={en ? "/organizer/events?lang=en" : "/organizer/events"}>{en ? "Organizer dashboard" : "Кабинет организатора"}</Link>}
        {languageSwitch}
      </nav>
    </header>
  );
}
