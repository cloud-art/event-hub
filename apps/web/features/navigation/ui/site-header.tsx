"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { getSessionNavigation, logoutBrowser } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { cardReturnPath } from "../../login/model/return-path";

type SiteHeaderProps = {
  lang: "ru" | "en";
  origin: string | null;
  languageSwitch?: ReactNode;
};

export function SiteHeader({ lang, origin, languageSwitch }: SiteHeaderProps) {
  const en = lang === "en";
  const path = usePathname() ?? "";
  const [session, setSession] = useState<"unknown" | "guest" | "member" | "staff">("unknown");
  const [identity, setIdentity] = useState<{ email: string; name?: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  useEffect(() => {
    let active: AbortController | undefined;
    async function refresh() {
      active?.abort();
      setSession("unknown");
      setIdentity(null);
      setLogoutError(false);
      if (!origin || document.hidden) return;
      const request = (active = new AbortController());
      try {
        const response = await getSessionNavigation(
          browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(10000)])),
        );
        const data = response.ok ? await response.json() : null;
        const state = data
          ? data.organizer
            ? "staff"
            : "member"
          : response.status === 401
            ? "guest"
            : "unknown";
        if (!request.signal.aborted) {
          setSession(state);
          const own = data && "identity" in data ? data.identity : null;
          if (
            own &&
            typeof own === "object" &&
            "email" in own &&
            typeof own.email === "string" &&
            own.email
          )
            setIdentity({
              email: own.email,
              name: "name" in own && typeof own.name === "string" ? own.name : undefined,
            });
        }
      } catch {
        /* Публичная страница остаётся доступной без личных ссылок. */
      }
    }
    void refresh();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void refresh();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", restore);
    return () => {
      active?.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", restore);
    };
  }, [origin]);
  return (
    <header className="site-header">
      <a className="site-brand" href={en ? "/?lang=en" : "/"}>
        <i aria-hidden="true" />
        <span>EventHub</span>
      </a>
      <nav aria-label={en ? "Site navigation" : "Разделы сайта"}>
        <Link
          aria-current={
            path === "/" ? "page" : path.startsWith("/events/") ? "location" : undefined
          }
          href={en ? "/?lang=en" : "/"}
        >
          {en ? "Catalog" : "Каталог"}
        </Link>
        {(session === "member" || session === "staff") && (
          <Link
            aria-current={path.startsWith("/me/events") ? "location" : undefined}
            href={en ? "/me/events?lang=en" : "/me/events"}
          >
            {en ? "My events" : "Мои мероприятия"}
          </Link>
        )}
        {session === "staff" && (
          <Link
            aria-current={path === "/organizer/events" ? "page" : undefined}
            href={en ? "/organizer/events?lang=en" : "/organizer/events"}
          >
            {en ? "Participants" : "Участники"}
          </Link>
        )}
      </nav>
      <div className="site-session">
        {languageSwitch}
        {identity && (
          <details
            className="relative min-w-0"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
            }}
          >
            <summary
              className="block max-w-[24rem] cursor-pointer truncate py-2 font-semibold text-primary"
              title={identity.email}
            >
              {identity.email}
            </summary>
            <div className="absolute end-0 z-20 grid w-64 max-w-[85vw] gap-1 border border-border bg-card p-4 wrap-anywhere shadow-lg">
              {identity.name && <strong>{identity.name}</strong>}
              <small>Email</small>
              <span>{identity.email}</span>
              <button
                type="button"
                className="min-h-11 cursor-pointer text-start text-primary"
                disabled={leaving}
                onClick={async () => {
                  if (!origin || leaving) return;
                  setLeaving(true);
                  setLogoutError(false);
                  try {
                    const result = await logoutBrowser(
                      { Origin: location.origin },
                      browserConfig(origin, AbortSignal.timeout(10000)),
                    );
                    if (!result.ok) throw new Error();
                    location.replace(en ? "/?lang=en" : "/");
                  } catch {
                    setLeaving(false);
                    setLogoutError(true);
                  }
                }}
              >
                {en ? "Sign out" : "Выйти"}
              </button>
              {logoutError && (
                <p role="alert">{en ? "Could not sign out." : "Не удалось выйти."}</p>
              )}
            </div>
          </details>
        )}
        {session === "guest" && (
          <a
            href={`/login?${new URLSearchParams({ lang, returnTo: cardReturnPath(location.pathname + location.search + location.hash) })}`}
          >
            {en ? "Sign in" : "Войти"}
          </a>
        )}
      </div>
    </header>
  );
}
