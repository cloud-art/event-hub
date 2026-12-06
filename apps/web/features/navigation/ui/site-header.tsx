"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { getSessionNavigation, logoutBrowser } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { cardReturnPath } from "../../login/model/return-path";
import type { HeaderSession } from "@/lib/server-session";

type SiteHeaderProps = {
  lang: "ru" | "en";
  origin: string | null;
  languageSwitch?: ReactNode;
  initialSession?: HeaderSession | null;
};

export function SiteHeader({
  lang,
  origin,
  languageSwitch,
  initialSession = null,
}: SiteHeaderProps) {
  const en = lang === "en";
  const path = usePathname() ?? "";
  const [refreshed, setRefreshed] = useState<{
    initial: HeaderSession | null;
    value: HeaderSession;
  } | null>(null);
  const snapshot =
    refreshed && refreshed.initial === initialSession
      ? refreshed.value
      : (initialSession ?? "unknown");
  const session =
    typeof snapshot === "object" ? (snapshot.organizer ? "staff" : "member") : snapshot;
  const identity = typeof snapshot === "object" ? snapshot.identity : null;
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  useEffect(() => {
    let active: AbortController | undefined;
    const setSnapshot = (value: HeaderSession) => setRefreshed({ initial: initialSession, value });
    async function refresh() {
      active?.abort();
      setLogoutError(false);
      if (!origin || document.hidden) {
        setSnapshot("unknown");
        return;
      }
      const request = (active = new AbortController());
      try {
        const response = await getSessionNavigation(
          browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(10000)])),
        );
        const data = response.ok ? await response.json() : null;
        if (!request.signal.aborted)
          setSnapshot(data ?? (response.status === 401 ? "guest" : "unknown"));
      } catch {
        if (!request.signal.aborted) setSnapshot("unknown");
      }
    }
    if (initialSession === null) void refresh();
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
  }, [origin, initialSession]);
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
            href={`/login?${new URLSearchParams({ lang, returnTo: cardReturnPath(path) })}`}
            onClick={(e) => {
              e.currentTarget.href = `/login?${new URLSearchParams({ lang, returnTo: cardReturnPath(location.pathname + location.search + location.hash) })}`;
            }}
          >
            {en ? "Sign in" : "Войти"}
          </a>
        )}
      </div>
    </header>
  );
}
