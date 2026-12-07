import Head from "next/head";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs } from "@/components/ui/tabs";
import { Empty } from "@/components/ui/empty";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  cancelRegistration,
  getAccountEvent,
  listAccountEvents,
  logoutBrowser,
} from "@/lib/generated/clients";
import type { AccountEvent as Summary, GetAccountEvent200 as Details } from "@/lib/generated/types";
import { browserConfig } from "@/lib/transport";
import { personalState } from "../model/personal-state";
import { PaymentLink } from "./payment-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, AlertDialog, DialogContent } from "@/components/ui/dialog";
import type { PublicLang } from "../../../app/events";
import { cardReturnPath } from "../../login/model/return-path";
import { eventStamp, eventZone } from "@/lib/event-stamp";
import { EventArtwork } from "../../event-poster/ui/event-artwork";

const paymentLabels = {
  ru: {
    checking: "Проверяем оплату",
    refunding: "Возврат в процессе",
    refunded: "Оплата возвращена",
    confirmed: "Запись подтверждена",
    canceled: "Оплата отменена",
  },
  en: {
    checking: "Payment is being checked",
    refunding: "Refund in progress",
    refunded: "Payment refunded",
    confirmed: "Registration confirmed",
    canceled: "Payment canceled",
  },
};
const seatLabels = {
  ru: {
    refunding: "Возврат за место в процессе",
    refunded: "Стоимость места возвращена",
    no_refund: "Запись отменена без возврата",
    canceled: "Запись отменена",
  },
  en: {
    refunding: "Seat refund in progress",
    refunded: "Seat cost refunded",
    no_refund: "Registration canceled without refund",
    canceled: "Registration canceled",
  },
};
type View =
  | "loading"
  | "login"
  | "missing"
  | "denied"
  | "error"
  | { events: Summary[]; historyEvents?: Summary[] }
  | { detail: Details };

const paidConsequences = {
  cancel_full_refund: {
    ru: "Если оплата прошла до отказа, все места группы будут отменены с полным возвратом стоимости отменённых мест.",
    en: "If payment preceded withdrawal, all group seats will be canceled with a full refund for the canceled seats.",
  },
  cancel_no_refund: {
    ru: "Если оплата прошла до отказа, все места группы будут отменены без возврата денег.",
    en: "If payment preceded withdrawal, all group seats will be canceled without a refund.",
  },
  keep_paid_group: {
    ru: "Если оплата прошла до отказа, оплаченные места сохранятся: срок отмены истёк.",
    en: "If payment preceded withdrawal, the paid seats will be kept because the cancellation deadline has passed.",
  },
};

function PaymentStates({ payments, lang }: Pick<Summary, "payments"> & { lang: PublicLang }) {
  if (!payments?.length) return null;
  return (
    <div aria-live="polite">
      {payments.map((payment, i) => (
        <div key={payment.groupId}>
          <Badge
            as="p"
            variant={payment.status === "confirmed" ? "success" : "muted"}
            className="py-1 font-semibold"
          >
            {payments.length > 1 && `${lang === "en" ? "Group" : "Группа"} ${i + 1}: `}
            {payment.status === "canceled" && payment.canceledSeats?.length
              ? lang === "en"
                ? "Registrations canceled"
                : "Записи отменены"
              : paymentLabels[lang][payment.status]}
          </Badge>
          {!!payment.canceledSeats?.length && (
            <ul>
              {payment.canceledSeats.map((seat) => (
                <li key={seat.email}>
                  {seat.email}: {seatLabels[lang][seat.status]}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

export function Times({ event, lang }: { event: Summary; lang: PublicLang }) {
  const zone = eventZone(event);
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ru-RU", {
      timeZone,
      dateStyle: "long",
      timeStyle: "short",
    }).format(new Date(event.startsAt));
  return (
    <div className="text-foreground">
      <time className="font-[650]" dateTime={event.startsAt}>
        {event.format === "online"
          ? `${format(zone)} (${lang === "en" ? "Moscow" : "Москва"})`
          : eventStamp(event.startsAt, zone, lang)}
      </time>
      {zone !== local && (
        <p className="text-[.9375rem] text-muted-foreground">
          {lang === "en" ? "Your time" : "Ваше время"}: {format(local)} ({local})
        </p>
      )}
    </div>
  );
}

export function AccountEvents({
  origin,
  id,
  lang,
}: {
  origin: string | null;
  id: string | null;
  lang: PublicLang;
}) {
  const en = lang === "en";
  const [view, setView] = useState<View>("loading");
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [target, setTarget] = useState<"cancel" | "withdraw">("cancel");
  const [consequence, setConsequence] = useState<keyof typeof paidConsequences | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    const sync = () => setHistoryOpen(location.hash === "#history");
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const cancellation = useRef<AbortController | null>(null);
  const activeRead = useRef<AbortController | null>(null);
  const [logoutError, setLogoutError] = useState(false);
  const path = `/me/events${id ? `/${encodeURIComponent(id)}` : ""}${en ? "?lang=en" : ""}`;
  useEffect(() => {
    if (view === "login") {
      const returnTo = cardReturnPath(location.pathname + location.search + location.hash);
      location.replace(`/login?${new URLSearchParams({ lang, returnTo })}`);
    }
  }, [view, lang]);
  useEffect(() => {
    if (leaving) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function clear() {
      clearTimeout(timer);
      activeRead.current?.abort();
      setView("loading");
    }
    async function load(background = false) {
      if (!background) clear();
      if (document.hidden) return;
      if (!origin) {
        setView("error");
        return;
      }
      const request = new AbortController();
      activeRead.current = request;
      try {
        const config = {
          ...browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(10000)])),
          headers: { "Accept-Language": lang },
        };
        const response = id
          ? await getAccountEvent(encodeURIComponent(id), config)
          : await listAccountEvents(config);
        let data: View =
          response.status === 401
            ? "login"
            : response.status === 403
              ? "denied"
              : response.status === 404
                ? "missing"
                : "error";
        if (response.ok) {
          const result = await response.json();
          data = "events" in result ? result : { detail: result };
        }
        if (!request.signal.aborted) {
          setView(data);
          if (
            !background &&
            typeof data === "object" &&
            "detail" in data &&
            /^#(?:cancel|withdraw)=/.test(location.hash)
          ) {
            const action = location.hash.startsWith("#withdraw=") ? "withdraw" : "cancel";
            const candidate = new URLSearchParams(location.hash.slice(1)).get(action);
            if (
              cardReturnPath(location.pathname + location.search + location.hash) !== "/" &&
              (action === "withdraw"
                ? personalState(data.detail).holds?.some(
                    (h) => h.id === candidate && h.canWithdraw && h.status !== "expired",
                  )
                : data.detail.registrations.some(
                    (row) => row.id === candidate && row.canCancel === true,
                  ))
            ) {
              setTarget(action);
              setSelected(candidate);
            } else history.replaceState(history.state, "", location.pathname + location.search);
          }
          const events =
            typeof data !== "object" ? [] : "detail" in data ? [data.detail] : data.events;
          if (
            events.some(
              (event) =>
                event.payments?.some(
                  (p) =>
                    p.status === "checking" ||
                    p.status === "refunding" ||
                    p.canceledSeats?.some((seat) => seat.status === "refunding"),
                ) || personalState(event).holds?.some((h) => h.status !== "expired"),
            )
          ) {
            timer = setTimeout(() => {
              if (!request.signal.aborted) void load(true);
            }, 5000);
          }
        }
      } catch {
        if (!request.signal.aborted) setView("error");
      }
    }
    void load();
    function resetAction() {
      cancellation.current?.abort();
      cancellation.current = null;
      setConsequence(null);
      setSelected(null);
      setSending(false);
      setNotice("");
    }
    const hide = () => {
      resetAction();
      clear();
    };
    const visibility = () => {
      resetAction();
      void load();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void load();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timer);
      activeRead.current?.abort();
      cancellation.current?.abort();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [origin, id, path, attempt, leaving, lang]);
  async function cancel(registration: string) {
    if (!origin || !id || cancellation.current) return;
    const request = new AbortController();
    cancellation.current = request;
    setSending(true);
    setNotice("");
    let needsLogin = false;
    let awaitingConsent = false;
    try {
      const config = browserConfig(
        origin,
        AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      );
      const response =
        target === "withdraw"
          ? await fetch(
              `${config.baseURL}/me/events/${encodeURIComponent(id)}/holds/${encodeURIComponent(registration)}${consequence ? `?acceptedPaidOutcome=${consequence}` : ""}`,
              {
                method: "DELETE",
                credentials: config.credentials,
                redirect: config.redirect,
                cache: config.cache,
                signal: config.signal,
              },
            )
          : await cancelRegistration(
              encodeURIComponent(id),
              encodeURIComponent(registration),
              config,
            );
      if (request.signal.aborted) return;
      if (response.status === 401) {
        needsLogin = true;
        history.replaceState(
          history.state,
          "",
          `${location.pathname}${location.search}#${new URLSearchParams({ [target]: registration })}`,
        );
        setView("login");
        return;
      }
      if (target === "withdraw" && [202, 204, 404, 409].includes(response.status)) {
        let alreadyPaid = false;
        if (response.status === 409) {
          const conflict = await response.json();
          if (request.signal.aborted) return;
          alreadyPaid = conflict.error === "already_paid";
          if (conflict.error === "paid_outcome_confirmation_required") {
            const outcome = conflict.requiredPaidOutcome;
            if (
              outcome !== "cancel_full_refund" &&
              outcome !== "cancel_no_refund" &&
              outcome !== "keep_paid_group"
            )
              throw new Error();
            awaitingConsent = true;
            setConsequence(outcome);
            return;
          }
        }
        setNotice(
          response.status === 202
            ? en
              ? "Checking withdrawal."
              : "Проверяем отказ от брони."
            : response.status === 204
              ? en
                ? "Reservation withdrawn."
                : "Бронь отменена."
              : alreadyPaid
                ? en
                  ? "The group was paid. Check the cancellation options for each seat."
                  : "Группа оплачена. Условия отмены можно проверить для каждого места отдельно."
                : en
                  ? "Reservation cannot be withdrawn."
                  : "Отказ от брони недоступен.",
        );
      } else if (response.status === 409) {
        if ((await response.json()).error !== "cancellation_closed") throw new Error();
        if (request.signal.aborted) return;
        setNotice(en ? "The cancellation deadline has passed." : "Срок отмены записи истёк.");
      } else {
        if (response.status !== 204 && response.status !== 404) throw new Error();
        setNotice(
          response.status === 204
            ? en
              ? "Registration canceled."
              : "Запись отменена."
            : en
              ? "Registration is unavailable."
              : "Запись недоступна.",
        );
      }
    } catch {
      if (request.signal.aborted) return;
      setNotice(
        en
          ? "Could not confirm cancellation. Check your registrations."
          : "Не удалось подтвердить отмену. Проверьте список записей.",
      );
    } finally {
      if (!request.signal.aborted) {
        if (!awaitingConsent && !needsLogin && /^#(?:cancel|withdraw)=/.test(location.hash))
          history.replaceState(history.state, "", location.pathname + location.search);
        cancellation.current = null;
        if (!awaitingConsent) {
          setSelected(null);
          setConsequence(null);
        }
        setSending(false);
      }
    }
    // Фоновый ответ, запрошенный до отмены, больше не может вернуть старые действия.
    activeRead.current?.abort();
    setView("loading");
    setAttempt((value) => value + 1);
  }
  async function logout() {
    if (!origin) return;
    setLeaving(true);
    setView("loading");
    try {
      const response = await logoutBrowser(
        { Origin: location.origin },
        browserConfig(origin, AbortSignal.timeout(10000)),
      );
      if (!response.ok) throw new Error();
      window.location.replace(en ? "/me/events?lang=en" : "/me/events");
    } catch {
      setLeaving(false);
      setLogoutError(true);
    }
  }
  const detail = typeof view === "object" && "detail" in view ? view.detail : null;
  const list = typeof view === "object" && "events" in view ? view : null;
  const hasHistory = Array.isArray(list?.historyEvents);
  const personal = personalState(detail);
  const singleHold = personal.holds?.length === 1;
  const selectedHold =
    target === "withdraw" &&
    personal.holds?.find((h) => h.id === selected && h.canWithdraw && h.status !== "expired");
  const selectedRow =
    target === "cancel"
      ? detail?.registrations.find(
          (row) => row.id === selected && !("canCancel" in row && row.canCancel !== true),
        )
      : null;
  const canConfirm = Boolean(
    selectedRow || selectedHold || (target === "withdraw" && consequence && selected && detail),
  );
  return (
    <main
      className={
        id
          ? "mt-1 min-[681px]:mt-3.5"
          : "max-[680px]:mt-6 [&>[role=status]]:m-0 [&>[role=status]]:py-5 [&>[role=alert]]:m-0 [&>[role=alert]]:py-5 [&>[role=alert]]:text-destructive"
      }
    >
      <Head>
        <title>{en ? "My events | EventHub" : "Мои мероприятия | EventHub"}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <AlertDialog.Root open={logoutError} onOpenChange={setLogoutError}>
        <DialogContent>
          <AlertDialog.Title>
            {en ? "Could not sign out. Please try again." : "Не удалось выйти. Попробуйте ещё раз."}
          </AlertDialog.Title>
          <AlertDialog.Close render={<Button type="button" />}>
            {en ? "Close" : "Закрыть"}
          </AlertDialog.Close>
        </DialogContent>
      </AlertDialog.Root>
      {id && (
        <Link
          className="mb-1 inline-flex min-h-11 items-center gap-1 font-semibold no-underline min-[681px]:mb-3.5"
          href={en ? "/me/events?lang=en" : "/me/events"}
        >
          <span aria-hidden="true">‹</span>
          {en ? "My events" : "Мои мероприятия"}
        </Link>
      )}
      {!singleHold && (
        <h1
          className={`font-serif font-medium ${id ? "mb-6 border-b border-input pb-4 text-balance" : "mt-0 mb-4 text-[1.875rem]/[1.04] min-[681px]:mb-5 min-[681px]:text-[3.625rem]"}`}
        >
          {detail?.title ??
            (id ? (en ? "Event" : "Мероприятие") : en ? "My events" : "Мои мероприятия")}
        </h1>
      )}
      {view === "denied" && <Alert as="p">{en ? "Access denied." : "Нет доступа."}</Alert>}
      {view === "error" && (
        <>
          <Alert as="p">{en ? "Could not load data." : "Не удалось загрузить данные."}</Alert>
          <Button type="button" variant="outline" onClick={() => setAttempt(attempt + 1)}>
            {en ? "Retry" : "Повторить"}
          </Button>
        </>
      )}
      {notice && view !== "login" && <p role="status">{notice}</p>}
      {en && !!detail?.fallbackFields?.length && (
        <p>Untranslated event details are shown in Russian.</p>
      )}
      {view === "missing" && !notice && (
        <p>{en ? "Event is unavailable." : "Мероприятие недоступно."}</p>
      )}
      {!id && view === "loading" && (
        <nav
          aria-label={en ? "Event views" : "Разделы записей"}
          className="flex gap-1.5 border-b border-border max-[680px]:py-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:border-b-2 [&_a]:border-transparent [&_a]:px-3.5 [&_a]:py-2.5 [&_a]:font-semibold [&_a]:no-underline [&_a:not([aria-current])]:text-foreground [&_[aria-current]]:border-primary"
        >
          <a href="#current" aria-current={!historyOpen ? "page" : undefined}>
            {en ? "Current" : "Актуальные"}
          </a>
          <a href="#history" aria-current={historyOpen ? "page" : undefined}>
            {en ? "History" : "История"}
          </a>
        </nav>
      )}
      {view === "loading" && (
        <section
          aria-busy="true"
          aria-label={
            id
              ? en
                ? "Event details"
                : "Данные мероприятия"
              : en
                ? "My events"
                : "Мои мероприятия"
          }
          className={id ? "max-w-4xl border-b border-border py-5" : "border-b border-border py-6"}
        >
          <div className="flex items-center gap-3" aria-hidden="true">
            <Skeleton className="h-16 w-14 shrink-0 rounded-lg min-[681px]:h-20 min-[681px]:w-28" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-3 w-24 rounded-none" />
              <Skeleton className="h-5 w-3/5 max-w-80 rounded-none" />
              <Skeleton className="h-3 w-2/5 max-w-56 rounded-none" />
            </div>
          </div>
          <Spinner label={en ? "Loading event data" : "Загружаем данные мероприятий"} />
        </section>
      )}
      {list &&
        (hasHistory ? (
          <Tabs.Root
            value={historyOpen ? "history" : "current"}
            onValueChange={(value) => {
              if (value !== "history" && value !== "current") return;
              location.hash = value;
              setHistoryOpen(value === "history");
            }}
          >
            <Tabs.List aria-label={en ? "Event views" : "Разделы записей"}>
              <Tabs.Tab value="current">{en ? "Current" : "Актуальные"}</Tabs.Tab>
              <Tabs.Tab value="history">{en ? "History" : "История"}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="current" tabIndex={-1} keepMounted>
              {!historyOpen && renderEvents(list.events, false)}
            </Tabs.Panel>
            <Tabs.Panel value="history" tabIndex={-1} keepMounted>
              {historyOpen && list.historyEvents && renderEvents(list.historyEvents, true)}
            </Tabs.Panel>
          </Tabs.Root>
        ) : (
          renderEvents(list.events, false)
        ))}
      {detail && (
        <div className={personal.holds?.length ? undefined : "max-w-4xl"}>
          <div
            className={
              personal.holds?.length
                ? "grid items-start gap-5 border-t border-border pt-4 min-[681px]:grid-cols-[minmax(0,18.75rem)_minmax(0,30rem)] min-[681px]:gap-12 min-[681px]:pt-7"
                : ""
            }
          >
            <section className={singleHold ? "text-sm [&>p]:my-0" : undefined}>
              <div className={singleHold ? "flex items-center gap-3 min-[681px]:block" : ""}>
                {!!personal.holds?.length &&
                  "theme" in detail &&
                  typeof detail.theme === "string" && (
                    <EventArtwork
                      theme={detail.theme}
                      className="aspect-[5/2] w-full rounded-lg min-[681px]:mb-3 max-[680px]:h-20 max-[680px]:w-[4.625rem] max-[680px]:shrink-0"
                    />
                  )}
                <div
                  className={
                    singleHold
                      ? "leading-[1.45] [&_time]:font-normal min-[681px]:text-base"
                      : undefined
                  }
                >
                  {singleHold && (
                    <Link
                      className="mb-1 block font-serif text-lg leading-[1.12] font-medium text-foreground no-underline hover:underline min-[681px]:mb-1.5 min-[681px]:text-[1.4375rem]"
                      href={`/events/${encodeURIComponent(detail.id)}${en ? "?lang=en" : ""}`}
                    >
                      {detail.title}
                    </Link>
                  )}
                  <Times event={detail} lang={lang} />
                  <p className="m-0 text-muted-foreground">
                    {detail.city}, {detail.venue}
                  </p>
                  {!singleHold && <p>{detail.description}</p>}
                </div>
              </div>
              {detail.streamUrl && (
                <p className="mt-4">
                  <a
                    className="inline-flex min-h-11 items-center font-[650]"
                    href={detail.streamUrl}
                    referrerPolicy="no-referrer"
                  >
                    {en ? "Go to stream" : "Перейти к трансляции"}
                  </a>
                </p>
              )}
              <div className="clear-both mt-6 border-y border-border py-3 empty:hidden [&_p]:m-0 [&_p]:font-[650] [&_ul]:mx-0 [&_ul]:mt-1 [&_ul]:mb-0">
                <PaymentStates
                  payments={detail.payments?.filter(
                    (p) =>
                      !personal.holds?.some((h) => h.id === p.groupId) || p.status !== "checking",
                  )}
                  lang={lang}
                />
              </div>
            </section>
            <div>
              {personal.holds?.map((h) => {
                const Heading = singleHold ? "h1" : "h2";
                return (
                  <section key={h.id} className="border-border not-first:border-t not-first:pt-3">
                    <Heading className="mt-0 mb-4 font-serif text-[1.75rem]/[1.12] font-medium min-[681px]:text-[2.125rem]">
                      {h.status === "checking"
                        ? paymentLabels[lang].checking
                        : h.status === "expired"
                          ? en
                            ? "Reservation expired"
                            : "Срок брони истёк"
                          : h.members?.length === 1
                            ? en
                              ? "Seat reserved"
                              : "Место забронировано"
                            : en
                              ? "Seats reserved"
                              : "Места забронированы"}
                    </Heading>
                    {!!h.members?.length && (
                      <ul className="ps-5">
                        {h.members.map((member) => (
                          <li key={member.email}>
                            {member.name} · {member.email}
                          </li>
                        ))}
                      </ul>
                    )}
                    {h.amount && (
                      <p className="my-4 flex flex-wrap items-baseline justify-between gap-2 border-y border-border py-3.5">
                        {h.members?.length === 1
                          ? en
                            ? "1 seat"
                            : "1 место"
                          : en
                            ? "Total:"
                            : "Итого:"}{" "}
                        <strong className="text-2xl leading-[1.45]">
                          {Number(h.amount).toLocaleString(en ? "en-GB" : "ru-RU", {
                            style: "currency",
                            currency: "RUB",
                            minimumFractionDigits: 0,
                          })}
                        </strong>
                      </p>
                    )}
                    {h.status === "awaiting_payment" && h.expiresAt && (
                      <p>
                        {en ? "Reserved until" : "Бронь до"}:{" "}
                        <time
                          className="font-bold text-primary tabular-nums"
                          dateTime={h.expiresAt}
                        >
                          {eventStamp(h.expiresAt, detail.timezone, lang)}
                        </time>
                      </p>
                    )}
                    {h.status === "awaiting_payment" && (
                      <p className="my-3">
                        {en
                          ? "Participation will be confirmed after payment."
                          : "Участие будет подтверждено после оплаты."}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                      {origin &&
                        id &&
                        h.status === "awaiting_payment" &&
                        (h.paymentUrl || h.startPayment) && (
                          <PaymentLink
                            origin={origin}
                            id={id}
                            groupId={h.id}
                            accountPath={path}
                            lang={lang}
                          />
                        )}
                      {h.canWithdraw && h.status !== "expired" && (
                        <Button
                          variant="ghost"
                          type="button"
                          aria-haspopup="dialog"
                          disabled={sending}
                          onClick={() => {
                            history.replaceState(
                              history.state,
                              "",
                              `${location.pathname}${location.search}#withdraw=${h.id}`,
                            );
                            setNotice("");
                            setConsequence(null);
                            setTarget("withdraw");
                            setSelected(h.id);
                          }}
                        >
                          {en ? "Withdraw reservation" : "Отказаться от брони"}
                        </Button>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
          {!!personal.history?.length && (
            <section>
              <h2>{en ? "History" : "История"}</h2>
              <ul>
                {personal.history.map((row) => (
                  <li key={row.id}>
                    {row.email}: {seatLabels[lang].canceled}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {detail.registrations.length > 0 && (
            <h2 className="mt-8">{en ? "Event registrations" : "Записи на мероприятие"}</h2>
          )}
          <ul className="list-none p-0">
            {detail.registrations.map((row) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3.5"
                key={row.id}
              >
                <span>{row.email}</span>
                <div className="flex flex-wrap gap-2">
                  {!("canCancel" in row && row.canCancel !== true) && (
                    <Button
                      type="button"
                      variant="outline"
                      aria-haspopup="dialog"
                      disabled={sending}
                      onClick={() => {
                        history.replaceState(
                          history.state,
                          "",
                          `${location.pathname}${location.search}#${new URLSearchParams({ cancel: row.id })}`,
                        );
                        setTarget("cancel");
                        setSelected(row.id);
                        setNotice("");
                      }}
                    >
                      {en ? "Cancel registration" : "Отменить запись"}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Dialog.Root
            open={canConfirm}
            disablePointerDismissal
            onOpenChange={(open, details) => {
              if (open) return;
              if (sending) {
                details.cancel();
                return;
              }
              if (/^#(?:cancel|withdraw)=/.test(location.hash))
                history.replaceState(history.state, "", location.pathname + location.search);
              setSelected(null);
              setConsequence(null);
            }}
          >
            <DialogContent>
              <Dialog.Title className="mt-0 font-serif font-medium">
                {target === "withdraw"
                  ? en
                    ? "Withdraw the whole reservation?"
                    : "Отказаться от всей брони?"
                  : en
                    ? "Cancel registration?"
                    : "Отменить запись?"}
              </Dialog.Title>
              <p role={consequence ? "alert" : undefined}>
                {target === "withdraw" && consequence
                  ? paidConsequences[consequence][lang]
                  : selectedHold
                    ? en
                      ? "A new registration is not guaranteed."
                      : "Новая запись не гарантирована."
                    : selectedRow?.email}
              </p>
              {selectedRow &&
                "refundPolicy" in selectedRow &&
                (selectedRow.refundPolicy === "full" ? (
                  <p>
                    {en
                      ? "The payer will receive a full refund for this seat."
                      : "Стоимость этого места полностью вернётся плательщику."}
                  </p>
                ) : selectedRow.refundPolicy === "none" ? (
                  <p>
                    {en
                      ? "This seat will be canceled without a refund."
                      : "Запись будет отменена без возврата стоимости места."}
                  </p>
                ) : null)}
              <div className="mt-5 flex flex-wrap gap-2">
                <Dialog.Close
                  render={<Button type="button" variant="outline" />}
                  disabled={sending}
                >
                  {target === "withdraw"
                    ? en
                      ? "Keep reservation"
                      : "Оставить бронь"
                    : en
                      ? "Keep registration"
                      : "Оставить запись"}
                </Dialog.Close>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={sending || !canConfirm}
                  loadingLabel={sending ? (en ? "Canceling" : "Отменяем") : undefined}
                  onClick={() => canConfirm && selected && cancel(selected)}
                >
                  {consequence
                    ? en
                      ? "Accept this outcome"
                      : "Подтвердить это последствие"
                    : en
                      ? "Confirm cancellation"
                      : "Подтвердить отмену"}
                </Button>
              </div>
            </DialogContent>
          </Dialog.Root>
          {!singleHold && detail.program.length > 0 && (
            <section className="mt-8 border-t border-border pt-1">
              <h2 className="mt-4">{en ? "Program" : "Программа"}</h2>
              <ol>
                {detail.program.map((line, i) => (
                  <li className="wrap-anywhere py-[.35rem]" key={i}>
                    {line}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {!singleHold && detail.speakers.length > 0 && (
            <section className="mt-8 border-t border-border pt-1">
              <h2 className="mt-4">{en ? "Speakers" : "Спикеры"}</h2>
              <ul>
                {detail.speakers.map((name, i) => (
                  <li className="wrap-anywhere py-[.35rem]" key={i}>
                    {name}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {typeof view === "object" && (
        <Button
          className="[body:has(.site-profile-trigger)_&]:hidden"
          type="button"
          variant="ghost"
          disabled={sending}
          onClick={logout}
        >
          {en ? "Sign out" : "Выйти"}
        </Button>
      )}
    </main>
  );

  function renderEvents(visibleEvents: Summary[], isHistory: boolean) {
    return visibleEvents.length === 0 ? (
      <Empty className="py-5">
        {isHistory
          ? en
            ? "No event history yet."
            : "История мероприятий пока пуста."
          : en
            ? "You have no events yet."
            : "У вас пока нет мероприятий."}
      </Empty>
    ) : (
      <ul className="mx-0 mt-0 mb-4 list-none p-0">
        {visibleEvents.map((event) => {
          const seat =
            !isHistory && event.isParticipant && personalState(event).cancellableOwnSeatId;
          return (
            <li
              key={event.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 border-border py-6 not-first:border-t max-[680px]:grid-cols-1 max-[680px]:py-[18px] [&_p]:mt-1 [&_p]:mb-0 [&>[aria-live]]:border-s-2 [&>[aria-live]]:border-border [&>[aria-live]]:ps-3.5 [&>[aria-live]]:text-[.9375rem]"
            >
              <div className="flex items-start gap-3 min-[681px]:items-center">
                {"theme" in event && typeof event.theme === "string" && (
                  <EventArtwork
                    theme={event.theme}
                    className="h-[4.25rem] w-14 shrink-0 rounded-lg min-[681px]:me-3 min-[681px]:h-[5.375rem] min-[681px]:w-28"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <Times event={event} lang={lang} />
                  {en && !!event.fallbackFields?.length && (
                    <p className="text-sm text-muted-foreground">
                      Untranslated event details are shown in Russian.
                    </p>
                  )}
                  <h2 className="my-[5px] font-serif text-lg leading-[1.12] font-medium min-[681px]:text-[1.375rem]">
                    <Link
                      className="text-primary no-underline hover:underline"
                      href={`/me/events/${encodeURIComponent(event.id)}${en ? "?lang=en" : ""}`}
                    >
                      {event.title}
                    </Link>
                  </h2>
                  {(event.invitationSource || (!event.isBooker && event.isParticipant)) && (
                    <p className="text-sm text-muted-foreground">
                      {en ? "You were invited" : "Вас пригласили"}
                      {event.invitationSource && (
                        <span className="block">
                          {en ? "Registered by" : "Запись оформил"}: {event.invitationSource}
                        </span>
                      )}
                    </p>
                  )}
                  <p className="m-0! text-sm leading-[1.55] text-muted-foreground">
                    {event.city}
                    {"venue" in event && typeof event.venue === "string" ? `, ${event.venue}` : ""}
                    {event.freeParticipation === true && ` · ${en ? "Free" : "Бесплатно"}`}
                  </p>
                </div>
              </div>
              <div
                className={`grid justify-items-start gap-1.5 min-[681px]:justify-self-end ${"theme" in event && event.theme ? "max-[680px]:ms-[4.25rem]" : ""}`}
              >
                {!event.payments?.length && event.isParticipant && !isHistory ? (
                  <Badge
                    as="p"
                    variant="success"
                    className="m-0! py-[3px] text-sm/[1.45] font-[650]"
                  >
                    {paymentLabels[lang].confirmed}
                  </Badge>
                ) : (
                  <PaymentStates payments={event.payments} lang={lang} />
                )}
                {seat && (
                  <Link
                    className={buttonVariants({
                      variant: "ghost",
                      className: "font-medium! text-muted-foreground!",
                    })}
                    href={`/me/events/${encodeURIComponent(event.id)}${en ? "?lang=en" : ""}#cancel=${seat}`}
                  >
                    {en ? "Cancel registration" : "Отменить запись"}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }
}
