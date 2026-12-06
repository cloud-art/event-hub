import Link from "next/link";
import { Spinner } from "@/components/ui/spinner";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { PublicLang } from "../../../app/events";
import { registrationCopy } from "./registration-copy";
import { createPaidCheckout, createFreeRegistration } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import type { CreatePaidCheckoutMutationRequest } from "@/lib/generated/types";
import { readRegistration, type RegistrationState } from "../model/access";
import { PaymentLink } from "../../account-events/ui/payment-link";

type Row = { id: number; name: string; email: string; mode: "hall" | "online" };
const emptyRow = (id: number): Row => ({ id, name: "", email: "", mode: "hall" });

export function Registration({
  origin,
  id,
  eventTitle,
  returnTo,
  accountPath,
  lang,
  initial = null,
}: {
  origin: string;
  id: string;
  eventTitle: string;
  returnTo: string;
  accountPath: string;
  lang: PublicLang;
  initial?: RegistrationState | null;
}) {
  const text = registrationCopy[lang];
  const [access, setAccess] = useState<RegistrationState["access"] | "loading">(
    initial?.access ?? "loading",
  );
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState(() => [
    initial?.bookerEmail ? { ...emptyRow(-1), email: initial.bookerEmail } : emptyRow(0),
  ]);
  const [bookerEmail, setBookerEmail] = useState(initial?.bookerEmail ?? "");
  const [closedReason, setClosedReason] = useState(initial?.closedReason ?? "");
  const [pending, setPending] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [canceled, setCanceled] = useState(false);
  const [paymentGroup, setPaymentGroup] = useState("");
  const [hasRecord, setHasRecord] = useState(initial?.hasRecord ?? false);
  const [error, setError] = useState("");
  const nextId = useRef(1);
  const ownDraft = useRef<Row | undefined>(undefined);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (confirmed || canceled || paymentGroup) result.current?.focus();
  }, [confirmed, canceled, paymentGroup]);
  const command = useRef<{ body: CreatePaidCheckoutMutationRequest; key: string } | null>(null);
  useEffect(() => {
    if (initial && !attempt) return;
    const controller = new AbortController();
    void readRegistration(
      id,
      browserConfig(origin, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])),
    ).then((state) => {
      if (controller.signal.aborted) return;
      setAccess(state.access);
      setClosedReason(state.closedReason);
      setHasRecord(state.hasRecord);
      setBookerEmail(state.bookerEmail);
      if (state.bookerEmail) setRows([{ ...emptyRow(-1), email: state.bookerEmail }]);
    });
    return () => controller.abort();
  }, [origin, id, attempt, initial]);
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
    const body = { participants };
    if (
      !command.current ||
      (!unresolved && JSON.stringify(command.current.body) !== JSON.stringify(body))
    )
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
        command.current.body,
        {
          "Idempotency-Key": command.current.key,
          ...(paid
            ? { "Accept-Language": lang, Accept: "application/vnd.eventhub.checkout+json" as const }
            : {}),
        },
        browserConfig(origin, AbortSignal.timeout(10000)),
      );
      const data = await response.json();
      if (
        paid &&
        response.status === 200 &&
        "groupId" in data &&
        data.groupId &&
        data.status === "canceled"
      ) {
        setCanceled(true);
        return;
      }
      if (
        paid &&
        "groupId" in data &&
        data.groupId &&
        ((response.status === 202 && data.status === "checking") ||
          (response.status === 200 &&
            ["confirmed", "expired", "refunding", "refunded"].includes(data.status)))
      ) {
        window.location.assign(accountPath);
        return;
      }
      if (
        paid &&
        "groupId" in data &&
        data.groupId &&
        response.status === 200 &&
        data.status === "awaiting_payment"
      ) {
        setPaymentGroup(data.groupId);
        return;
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
        // Только отказ по самой команде разрешает изменить группу после потери ответа.
        if (
          (response.status === 422 && data.error === "invalid_participants") ||
          (response.status === 409 &&
            [
              "duplicate",
              "insufficient",
              "group_limit",
              "registration_closed",
              "unsupported_mode",
            ].includes(data.error))
        ) {
          command.current = null;
          setUnresolved(false);
        }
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
  if (access === "loading") return <Spinner label={text.loading} />;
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
  if (canceled)
    return (
      <p role="status" ref={result} tabIndex={-1}>
        {lang === "en" ? "Reservation canceled." : "Бронь отменена."}
      </p>
    );
  if (confirmed || paymentGroup)
    return (
      <>
        <p
          ref={result}
          tabIndex={-1}
          className="rounded-lg bg-success p-3 font-semibold text-success-foreground"
          role="status"
        >
          {paymentGroup ? text.reserved : text.confirmed} {rows.length}.
        </p>
        {paymentGroup && (
          <span className="me-3">
            <PaymentLink
              origin={origin}
              id={id}
              groupId={paymentGroup}
              accountPath={accountPath}
              lang={lang}
            />
          </span>
        )}
        <Link className="inline-flex min-h-11 items-center underline" href={accountPath}>
          {lang === "en" ? "My events" : "Мои мероприятия"}
        </Link>
      </>
    );
  return (
    <>
      <Dialog.Root disablePointerDismissal>
        <Dialog.Trigger render={<Button type="button" />}>
          {lang === "en" ? "Register" : "Записаться"}
        </Dialog.Trigger>
        <DialogContent>
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="m-0 font-serif text-[1.75rem]/tight font-medium">
              {access.price === null ? text.free : text.paid}
            </Dialog.Title>
            <Dialog.Close render={<Button type="button" variant="ghost" />}>
              {lang === "en" ? "Close" : "Закрыть"}
            </Dialog.Close>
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
                <Checkbox
                  checked={rows.some((row) => row.id === -1)}
                  disabled={
                    pending ||
                    unresolved ||
                    (rows.length >= 10 && !rows.some((row) => row.id === -1))
                  }
                  onCheckedChange={(checked) => {
                    if (checked) {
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
                <Field className="text-sm font-semibold">
                  <FieldLabel>{text.name}</FieldLabel>
                  <Input
                    required
                    name={`name-${row.id}`}
                    value={row.name}
                    onChange={(e) => edit(row.id, { name: e.target.value })}
                  />
                </Field>
                <Field className="text-sm font-semibold">
                  <FieldLabel>Email</FieldLabel>
                  <Input
                    required
                    readOnly={row.id === -1}
                    type="email"
                    name={`email-${row.id}`}
                    value={row.email}
                    onChange={(e) => edit(row.id, { email: e.target.value })}
                  />
                </Field>
                {access.format === "hybrid" && (
                  <div className="grid min-w-0 gap-1 text-sm font-semibold">
                    <Select
                      label={text.format}
                      disabled={pending || unresolved}
                      value={row.mode}
                      onValueChange={(mode) => {
                        if (mode === "hall" || mode === "online") edit(row.id, { mode });
                      }}
                      items={[
                        { value: "hall", label: text.hall },
                        { value: "online", label: text.online },
                      ]}
                    />
                  </div>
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
            <Button
              className="justify-self-start"
              type="submit"
              disabled={pending}
              loadingLabel={pending ? text.sending : undefined}
            >
              {access.price === null ? text.confirm : text.reserve}
            </Button>
            {error && (
              <p className="border-s-2 border-destructive ps-3 text-destructive" role="alert">
                {error}
              </p>
            )}
          </form>
        </DialogContent>
      </Dialog.Root>
      {ownRecord}
    </>
  );
}
