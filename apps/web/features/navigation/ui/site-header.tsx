import Link from "next/link";
import type { ReactNode } from "react";

type SiteHeaderProps = {
  lang: "ru" | "en";
  languageSwitch?: ReactNode;
};

export function SiteHeader({ lang, languageSwitch }: SiteHeaderProps) {
  const en = lang === "en";
  return (
    <header className="flex min-h-[4.375rem] flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-background px-[max(1.25rem,calc((100%_-_60rem)/2))] py-4 [&_a]:no-underline [&_a:hover]:text-primary-hover! [&_a:hover]:underline!">
      <a className="font-[Georgia,serif] text-2xl/[1.55] font-[750] text-foreground!" href={en ? "/?lang=en" : "/"}>EventHub</a>
      <nav className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 [&_a]:py-2 [&_a]:text-base/[1.55] [&_a]:font-semibold [&_a]:wrap-anywhere [&_a]:text-primary">
        <Link href={en ? "/me/events?lang=en" : "/me/events"}>{en ? "My events" : "Мои мероприятия"}</Link>
        <Link href={en ? "/organizer/events?lang=en" : "/organizer/events"}>{en ? "Organizer dashboard" : "Кабинет организатора"}</Link>
        {languageSwitch}
      </nav>
    </header>
  );
}
