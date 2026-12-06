import Head from "next/head";
import type { InferGetServerSidePropsType } from "next";
import type { ReactNode } from "react";
import type { loginProps } from "../server";
import { EventArtwork } from "../../event-poster/ui/event-artwork";

type Props = Pick<InferGetServerSidePropsType<typeof loginProps>, "event" | "lang" | "returnPath">;

export function AccountEntry({
  event,
  lang,
  returnPath,
  title,
  children,
}: Props & { title: string; children: ReactNode }) {
  const en = lang === "en";
  return (
    <main className="mt-1 min-[681px]:mt-3.5">
      <Head>
        <title>{`${title} | EventHub`}</title>
      </Head>
      <a
        href={returnPath}
        className="mb-4 flex min-h-[49px] items-center border-b border-border pb-1 font-semibold no-underline min-[681px]:mb-7 min-[681px]:min-h-[59px] min-[681px]:pb-3.5"
      >
        <span className="-ms-px whitespace-pre" aria-hidden="true">
          ‹{" "}
        </span>
        {en ? "Back" : event ? "К мероприятию" : "Назад"}
      </a>
      <div
        className={
          event
            ? "grid gap-5 min-[681px]:grid-cols-[minmax(0,18.75rem)_minmax(0,30rem)] min-[681px]:gap-12"
            : "mx-auto max-w-sm"
        }
      >
        {event && (
          <aside className="text-sm leading-[1.45] text-muted-foreground min-[681px]:text-base min-[681px]:[&_p]:m-0 max-[680px]:grid max-[680px]:grid-cols-[4.5rem_minmax(0,1fr)] max-[680px]:gap-x-3 max-[680px]:items-center max-[680px]:[&_h2]:m-0 max-[680px]:[&_p]:m-0">
            <EventArtwork
              theme={event.theme}
              className="aspect-[5/2] w-full rounded-lg max-[680px]:h-20 max-[680px]:w-[4.5rem]"
            />
            <div>
              <h2
                className="font-serif text-lg leading-[1.12] font-medium text-foreground max-[680px]:mb-1! min-[681px]:mt-3.5 min-[681px]:mb-2 min-[681px]:text-2xl"
                lang={en && event.fallbackFields.includes("title") ? "ru" : undefined}
              >
                {event.title}
              </h2>
              <p>{event.time}</p>
              <p>
                <span lang={en && event.fallbackFields.includes("city") ? "ru" : undefined}>
                  {event.city}
                </span>
                ,{" "}
                <span lang={en && event.fallbackFields.includes("venue") ? "ru" : undefined}>
                  {event.venue}
                </span>
              </p>
            </div>
          </aside>
        )}
        <div className="min-w-0">
          <h1 className="mt-0 mb-3 font-serif text-[1.75rem]/[1.12] font-medium min-[681px]:text-[2.125rem]">
            {title}
          </h1>
          {children}
        </div>
      </div>
    </main>
  );
}
