"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getSessionNavigation, logoutBrowser } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { cardReturnPath } from "../../login/model/return-path";
import type { HeaderSession } from "@/lib/server-session";

type SiteHeaderProps = {
  lang: "ru" | "en";
  origin: string | null;
  languageSwitch?: ReactNode;
  initialSession?: HeaderSession | null;
  returnPath?: string;
  resolvedUrl?: string;
};

function subscribeLocation(notify: () => void) {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
}

export function SiteHeader({
  lang,
  origin,
  languageSwitch,
  initialSession = null,
  returnPath,
  resolvedUrl,
}: SiteHeaderProps) {
  const en = lang === "en";
  const path = usePathname() ?? "";
  const search = useSearchParams()?.toString();
  const target = useSyncExternalStore(
    subscribeLocation,
    () => returnPath ?? cardReturnPath(location.pathname + location.search + location.hash),
    () => returnPath ?? cardReturnPath(resolvedUrl ?? path + (search ? `?${search}` : "")),
  );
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
  const [profile, setProfile] = useState<{ open: boolean; container?: HTMLElement } | null>(null);
  const mountProfile = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const theme = node.closest<HTMLElement>("[data-eventhub-theme]");
    setProfile({
      open: CSS.supports("selector(:popover-open)") && node.matches(":popover-open"),
      container: theme && !theme.contains(document.body) ? theme : undefined,
    });
  }, []);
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
    let mounted = true;
    if (initialSession === null || initialSession === "unknown")
      queueMicrotask(() => {
        if (mounted) void refresh();
      });
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void refresh();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", restore);
    window.addEventListener("eventhub:session-changed", refresh);
    return () => {
      mounted = false;
      active?.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("eventhub:session-changed", refresh);
    };
  }, [origin, initialSession]);
  const profileContent = identity && (
    <>
      {identity.name && <strong>{identity.name}</strong>}
      <small>Email</small>
      <span>{identity.email}</span>
      <Button
        type="button"
        variant="ghost"
        className="cursor-pointer justify-start px-0 text-start"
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
      </Button>
      {logoutError && <p role="alert">{en ? "Could not sign out." : "Не удалось выйти."}</p>}
    </>
  );
  const triggerProps = {
    className:
      "site-profile-trigger block w-full max-w-96 cursor-pointer truncate py-2 text-start font-semibold text-primary",
    title: identity?.email,
  };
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
          <div className="site-profile relative min-w-0">
            {!profile ? (
              <>
                <button type="button" popoverTarget="site-profile-panel" {...triggerProps}>
                  {identity.email}
                </button>
                <div
                  id="site-profile-panel"
                  popover="auto"
                  data-slot="popup-fallback"
                  ref={mountProfile}
                  className="w-64 max-w-[85vw] gap-1 border border-border bg-card p-4 wrap-anywhere shadow-lg [&:popover-open]:grid"
                >
                  {profileContent}
                </div>
              </>
            ) : (
              <Popover defaultOpen={profile.open}>
                <PopoverTrigger {...triggerProps}>{identity.email}</PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={0}
                  container={profile.container}
                  aria-label={en ? "Profile" : "Профиль"}
                  className="grid w-64 max-w-[85vw] gap-1 wrap-anywhere"
                >
                  {profileContent}
                </PopoverContent>
              </Popover>
            )}
          </div>
        )}
        {session === "guest" && (
          <a href={`/login?${new URLSearchParams({ lang, returnTo: target })}`}>
            {en ? "Sign in" : "Войти"}
          </a>
        )}
      </div>
    </header>
  );
}
