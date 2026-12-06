import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { PublicLang } from "../../../app/events";
import { registrationCopy } from "./registration-copy";
import {
  getAccountEvent,
  registrationAccess,
  createPaidCheckout,
  createFreeRegistration,
} from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import type {
  RegistrationAccess200,
  CreatePaidCheckoutMutationRequest,
} from "@/lib/generated/types";

type Format = NonNullable<RegistrationAccess200["format"]>;
type Access = { format: Format; price: string | null };
type Row = { id: number; name: string; email: string; mode: "hall" | "online" };
const emptyRow = (id: number): Row => ({ id, name: "", email: "", mode: "hall" });

export function Registration({
  origin,
  id,
  eventTitle,
  returnTo,
  accountPath,
  lang,
}: {
  origin: string;
  id: string;
  eventTitle: string;
  returnTo: string;
  accountPath: string;
  lang: PublicLang;
}) {
  const text = registrationCopy[lang];
  const [access, setAccess] = useState<
    Access | "guest" | "loading" | "closed" | "denied" | "error"
  >("loading");
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState([emptyRow(0)]);
  const [bookerEmail, setBookerEmail] = useState("");
  const [closedReason, setClosedReason] = useState("");
  const [pending, setPending] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [paymentUrl, setPaymentUrl] = useState("");
  const [hasRecord, setHasRecord] = useState(false);
  const [error, setError] = useState("");
  const nextId = useRef(1);
  const ownDraft = useRef<Row | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (confirmed || paymentUrl) result.current?.focus();
  }, [confirmed, paymentUrl]);
  const command = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const r = await registrationAccess(encodeURIComponent(id), {
          ...browserConfig(origin, AbortSignal.timeout(8000)),
          redirect: "follow",
        });
        const data = r.ok ? await r.json() : null;
        if (!active) return;
        if (r.status === 401) {
          setAccess("guest");
          return;
        }
        if (r.status === 403) {
          setAccess("denied");
          return;
        }
        if (
          data?.available &&
          "bookerEmail" in data &&
          typeof data.bookerEmail === "string" &&
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.bookerEmail)
        ) {
          setBookerEmail(data.bookerEmail);
          setRows([{ ...emptyRow(-1), email: data.bookerEmail }]);
        }
        if (data?.available === false) {
          setClosedReason("reason" in data && typeof data.reason === "string" ? data.reason : "");
          setAccess("closed");
        } else if (
          !data?.available ||
          !data.format ||
          !["onsite", "online", "hybrid"].includes(data.format)
        ) {
          setAccess("error");
          return;
        } else if (data.kind === undefined) setAccess({ format: data.format, price: null });
        else if (
          data.kind === "paid" &&
          typeof data.price === "string" &&
          /^\d{1,9}\.\d{2}$/.test(data.price)
        ) {
          setAccess({ format: data.format, price: data.price });
        } else {
          setAccess("error");
          return;
        }
      } catch {
        if (active) setAccess("error");
        return;
      }
      if (!active) return;
      try {
        const response = await getAccountEvent(
          encodeURIComponent(id),
          browserConfig(origin, AbortSignal.timeout(8000)),
        );
        const record = response.ok ? await response.json() : null;
        if (active) setHasRecord(record?.isParticipant === true || record?.isBooker === true);
      } catch {
        /* Недоступность кабинета не меняет результат проверки новой записи. */
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [origin, id, attempt]);
  function edit(id: number, patch: Partial<Row>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    setError("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || typeof access === "string") return;
    const paid = access.price !== null;
    const participants: CreatePaidCheckoutMutationRequest["participants"] = rows.map((row) => ({
      name: row.name.trim(),
      email: row.email.trim(),
      mode: access.format === "online" ? "online" : row.mode,
    }));
    for (const [i, person] of participants.entries()) {
      const message = !person.name
        ? text.missingName
        : participants.slice(0, i).some((p) => p.email.toLowerCase() === person.email.toLowerCase())
          ? text.repeatedEmail
          : "";
      if (message) {
        setError(`${text.participant} ${i + 1}: ${message}`);
        e.currentTarget
          .querySelector<HTMLInputElement>(
            `[name="${person.name ? "email" : "name"}-${rows[i].id}"]`,
          )
          ?.focus();
        return;
      }
    }
    const body = JSON.stringify({ participants });
    if (command.current?.body !== body)
      command.current = {
        body,
        key: Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join(""),
      };
    setPending(true);
    setError("");
    try {
      const create = paid ? createPaidCheckout : createFreeRegistration;
      const response = await create(
        encodeURIComponent(id),
        { participants },
        { "Idempotency-Key": command.current.key, ...(paid ? { "Accept-Language": lang } : {}) },
        browserConfig(origin, AbortSignal.timeout(10000)),
      );
      const data = await response.json();
      if (
        paid &&
        "groupId" in data &&
        data.groupId &&
        response.status === 202 &&
        data.status === "checking"
      ) {
        window.location.assign(accountPath);
        return;
      }
      if (
        paid &&
        "groupId" in data &&
        data.groupId &&
        response.status === 200 &&
        data.status === "awaiting_payment" &&
        typeof data.confirmationUrl === "string"
      ) {
        const url = new URL(data.confirmationUrl);
        if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
          setPaymentUrl(url.href);
          return;
        }
      }
      if (!paid && response.ok && "status" in data && data.status === "confirmed" && data.groupId) {
        setConfirmed(true);
        return;
      }
      if (response.status === 401) {
        setAccess("guest");
        return;
      }
      if (
        !response.ok &&
        "error" in data &&
        Object.hasOwn(text.errors, data.error) &&
        (response.status < 500 || data.error === "payment_unavailable")
      ) {
        setUnresolved(false);
        setError(text.errors[data.error as keyof typeof text.errors]);
      } else {
        setUnresolved(true);
        setError(text.lost);
      }
    } catch {
      setUnresolved(true);
      setError(text.lost);
    } finally {
      setPending(false);
    }
  }
  if (access === "loading") return <p role="status">{text.loading}</p>;
  const ownRecord = hasRecord && (
    <Link className="me-3 inline-flex min-h-11 items-center" href={accountPath}>
      {lang === "en" ? "View my registration" : "Открыть мою запись"}
    </Link>
  );
  if (access === "closed")
    return (
      <>
        <p role="status">
          {closedReason === "not_open_yet"
            ? lang === "en"
              ? "Registration has not opened yet."
              : "Запись ещё не открылась."
            : closedReason === "closed"
              ? text.errors.registration_closed
              : text.errors.registration_unavailable}
        </p>
        {ownRecord}
      </>
    );
  if (access === "denied") return <p role="status">{text.denied}</p>;
  if (access === "error")
    return (
      <div>
        <p role="alert">{text.accessError}</p>
        <Button
          variant="outline"
          type="button"
          onClick={() => {
            setAccess("loading");
            setAttempt((n) => n + 1);
          }}
        >
          {text.retryAccess}
        </Button>
      </div>
    );
  if (access === "guest")
    return (
      <Link className={buttonVariants()} href={{ pathname: "/login", query: { lang, returnTo } }}>
        {text.signIn}
      </Link>
    );
  if (confirmed || paymentUrl)
    return (
      <>
        <p
          ref={result}
          tabIndex={-1}
          className="rounded-lg bg-success p-3 font-semibold text-success-foreground"
          role="status"
        >
          {paymentUrl ? text.reserved : text.confirmed} {rows.length}.
        </p>
        {paymentUrl && (
          <a className={buttonVariants({ className: "me-3" })} href={paymentUrl}>
            {text.pay}
          </a>
        )}
        <Link className="inline-flex min-h-11 items-center underline" href={accountPath}>
          {lang === "en" ? "My events" : "Мои мероприятия"}
        </Link>
      </>
    );
  return (
    <>
      {ownRecord}
      <Button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        {lang === "en" ? "Register" : "Записаться"}
      </Button>
      <dialog ref={dialog} aria-labelledby="registration-title" className="registration-dialog">
        <div className="flex items-start justify-between gap-3">
          <h2 id="registration-title" className="m-0 font-serif text-[1.75rem]/tight font-medium">
            {access.price === null ? text.free : text.paid}
          </h2>
          <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>
            {lang === "en" ? "Close" : "Закрыть"}
          </Button>
        </div>
        <p className="text-muted-foreground">
          {eventTitle}
          {access.price !== null && (
            <>
              {" "}
              ·{" "}
              {Number(access.price).toLocaleString(lang, {
                style: "currency",
                currency: "RUB",
                minimumFractionDigits: 0,
              })}{" "}
              {lang === "en" ? "per seat" : "за место"}
            </>
          )}
        </p>
        <form className="mt-4 grid min-w-0 gap-4" onSubmit={submit}>
          {bookerEmail && (
            <label className="flex min-h-11 items-center gap-2">
              <input
                className="size-[18px] accent-primary"
                type="checkbox"
                checked={rows.some((row) => row.id === -1)}
                disabled={
                  pending || unresolved || (rows.length >= 10 && !rows.some((row) => row.id === -1))
                }
                onChange={(e) => {
                  if (e.target.checked) {
                    const colleagues = rows.filter(
                      (row) => rows.length !== 1 || row.name || row.email,
                    );
                    setRows([
                      { ...(ownDraft.current ?? emptyRow(-1)), email: bookerEmail },
                      ...colleagues,
                    ]);
                  } else {
                    ownDraft.current = rows.find((row) => row.id === -1);
                    setRows(
                      rows.length === 1
                        ? [emptyRow(nextId.current++)]
                        : rows.filter((row) => row.id !== -1),
                    );
                  }
                  setError("");
                }}
              />
              {lang === "en" ? "I am attending" : "Я участвую"}
            </label>
          )}
          {rows.map((row, i) => (
            <fieldset
              className="grid min-w-0 gap-2 border-b border-border py-3 [&_label]:grid [&_label]:gap-1 [&_label]:text-sm [&_label]:font-semibold"
              key={row.id}
              disabled={pending || unresolved}
            >
              <legend className="font-semibold">
                {text.participant} {i + 1}
              </legend>
              <label>
                {text.name}
                <Input
                  required
                  name={`name-${row.id}`}
                  value={row.name}
                  onChange={(e) => edit(row.id, { name: e.target.value })}
                />
              </label>
              <label>
                Email
                <Input
                  required
                  readOnly={row.id === -1}
                  type="email"
                  name={`email-${row.id}`}
                  value={row.email}
                  onChange={(e) => edit(row.id, { email: e.target.value })}
                />
              </label>
              {access.format === "hybrid" && (
                <label>
                  {text.format}
                  <NativeSelect
                    value={row.mode}
                    onChange={(e) => edit(row.id, { mode: e.target.value as Row["mode"] })}
                  >
                    <option value="hall">{text.hall}</option>
                    <option value="online">{text.online}</option>
                  </NativeSelect>
                </label>
              )}
              {rows.length > 1 && row.id !== -1 && (
                <Button
                  className="justify-self-start"
                  variant="ghost"
                  type="button"
                  aria-label={`${text.removeParticipant} ${i + 1}`}
                  onClick={() => {
                    setRows(rows.filter((r) => r.id !== row.id));
                    setError("");
                  }}
                >
                  {text.remove}
                </Button>
              )}
            </fieldset>
          ))}
          <Button
            className="justify-self-start"
            variant="outline"
            type="button"
            disabled={pending || unresolved || rows.length >= 10}
            onClick={() => setRows([...rows, emptyRow(nextId.current++)])}
          >
            {text.add}
          </Button>
          {access.price !== null && (
            <p
              className="m-0 flex flex-wrap items-baseline justify-between gap-2 border-y border-border py-3.5 tabular-nums"
              aria-live="polite"
            >
              <span>
                {text.total}:{" "}
                <strong className="text-xl">
                  {((Number(access.price.replace(".", "")) * rows.length) / 100).toLocaleString(
                    lang === "en" ? "en-GB" : "ru-RU",
                    { style: "currency", currency: "RUB" },
                  )}
                </strong>
              </span>
              <span>
                {rows.length} ×{" "}
                {Number(access.price).toLocaleString(lang, {
                  style: "currency",
                  currency: "RUB",
                  minimumFractionDigits: 0,
                })}
              </span>
            </p>
          )}
          <Button className="justify-self-start" type="submit" disabled={pending}>
            {pending ? text.sending : access.price === null ? text.confirm : text.reserve}
          </Button>
          {error && (
            <p className="border-s-2 border-destructive ps-3 text-destructive" role="alert">
              {error}
            </p>
          )}
        </form>
      </dialog>
    </>
  );
}
