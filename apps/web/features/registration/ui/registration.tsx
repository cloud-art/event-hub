import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { PublicLang } from "../../../app/events";
import { registrationCopy } from "./registration-copy";
import { registrationAccess, createPaidCheckout, createFreeRegistration } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import type { RegistrationAccess200, CreatePaidCheckoutMutationRequest } from "@/lib/generated/types";

type Format = NonNullable<RegistrationAccess200["format"]>;
type Access = { format: Format; price: string | null };
type Row = { id: number; name: string; email: string; mode: "hall" | "online" };
const emptyRow = (id: number): Row => ({ id, name: "", email: "", mode: "hall" });

export function Registration({ origin, id, returnTo, accountPath, lang }: { origin: string; id: string; returnTo: string; accountPath: string; lang: PublicLang }) {
  const text = registrationCopy[lang];
  const [access, setAccess] = useState<Access | "guest" | "loading" | "closed" | "denied" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState([emptyRow(0)]);
  const [pending, setPending] = useState(false);
  const [unresolved, setUnresolved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const nextId = useRef(1);
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (confirmed) result.current?.focus(); }, [confirmed]);
  const command = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const r = await registrationAccess(encodeURIComponent(id), { ...browserConfig(origin, AbortSignal.timeout(8000)), redirect: "follow" });
        const data = r.ok ? await r.json() : null;
        if (!active) return;
        if (r.status === 401) { setAccess("guest"); return; }
        if (r.status === 403) { setAccess("denied"); return; }
        if (data?.available === false) { setAccess("closed"); return; }
        if (!data?.available || !data.format || !["onsite", "online", "hybrid"].includes(data.format)) { setAccess("error"); return; }
        if (data.kind === undefined) setAccess({ format: data.format, price: null });
        else if (data.kind === "paid" && typeof data.price === "string" && /^\d{1,9}\.\d{2}$/.test(data.price)) {
          setAccess({ format: data.format, price: data.price });
        } else setAccess("error");
      } catch { if (active) setAccess("error"); }
    }
    void load();
    return () => { active = false; };
  }, [origin, id, attempt]);
  function edit(id: number, patch: Partial<Row>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...patch } : row));
    setError("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || typeof access === "string") return;
    const paid = access.price !== null;
    const participants: CreatePaidCheckoutMutationRequest["participants"] = rows.map(row => ({ name: row.name.trim(), email: row.email.trim(), mode: access.format === "online" ? "online" : row.mode }));
    for (const [i, person] of participants.entries()) {
      const message = !person.name ? text.missingName : participants.slice(0, i).some(p => p.email.toLowerCase() === person.email.toLowerCase()) ? text.repeatedEmail : "";
      if (message) {
        setError(`${text.participant} ${i + 1}: ${message}`);
        e.currentTarget.querySelector<HTMLInputElement>(`[name="${person.name ? "email" : "name"}-${rows[i].id}"]`)?.focus();
        return;
      }
    }
    const body = JSON.stringify({ participants });
    if (command.current?.body !== body) command.current = { body, key: Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("") };
    setPending(true);
    setError("");
    try {
      const create = paid ? createPaidCheckout : createFreeRegistration;
      const response = await create(encodeURIComponent(id), { participants }, { "Idempotency-Key": command.current.key },
        browserConfig(origin, AbortSignal.timeout(10000)));
      const data = await response.json();
      if (paid && "groupId" in data && data.groupId && response.status === 202 && data.status === "checking") {
        window.location.assign(accountPath); return;
      }
      if (paid && "groupId" in data && data.groupId && response.status === 200 && data.status === "awaiting_payment" && typeof data.confirmationUrl === "string") {
        const url = new URL(data.confirmationUrl);
        if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) { window.location.assign(url.href); return; }
      }
      if (!paid && response.ok && "status" in data && data.status === "confirmed" && data.groupId) { setConfirmed(true); return; }
      if (response.status === 401) { setAccess("guest"); return; }
      if (!response.ok && "error" in data && Object.hasOwn(text.errors, data.error)
        && (response.status < 500 || data.error === "payment_unavailable")) {
        setUnresolved(false);
        setError(text.errors[data.error as keyof typeof text.errors]);
      } else {
        setUnresolved(true); setError(text.lost);
      }
    } catch { setUnresolved(true); setError(text.lost); }
    finally { setPending(false); }
  }
  if (access === "loading") return <p role="status">{text.loading}</p>;
  if (access === "closed") return <p role="status">{text.errors.registration_unavailable}</p>;
  if (access === "denied") return <p role="status">{text.denied}</p>;
  if (access === "error") return <div><p role="alert">{text.accessError}</p><Button variant="outline" type="button" onClick={() => {
    setAccess("loading"); setAttempt(n => n + 1);
  }}>{text.retryAccess}</Button></div>;
  if (access === "guest") return <Link href={{ pathname: "/login", query: { lang, returnTo } }}>{text.signIn}</Link>;
  if (confirmed) return <p ref={result} tabIndex={-1} className="rounded-lg bg-success p-3 font-semibold text-success-foreground" role="status">{text.confirmed} {rows.length}.</p>;
  return <><Button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>{lang === "en" ? "Register" : "Записаться"}</Button>
  <dialog ref={dialog} aria-labelledby="registration-title" className="registration-dialog">
    <div className="flex items-start justify-between gap-3"><h2 id="registration-title" className="m-0 font-serif">{access.price === null ? text.free : text.paid}</h2>
    <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>{lang === "en" ? "Close" : "Закрыть"}</Button></div>
  <form className="mt-4 grid min-w-0 gap-4" onSubmit={submit}>
    {rows.map((row, i) => <fieldset className="grid min-w-0 gap-3 border-t border-border pt-3 [&_label]:grid [&_label]:gap-1 [&_label]:text-sm [&_label]:font-semibold" key={row.id} disabled={pending || unresolved}><legend className="pe-2 font-semibold">{text.participant} {i + 1}</legend>
      <label>{text.name}<Input required name={`name-${row.id}`} value={row.name} onChange={e => edit(row.id, { name: e.target.value })} /></label>
      <label>Email<Input required type="email" name={`email-${row.id}`} value={row.email} onChange={e => edit(row.id, { email: e.target.value })} /></label>
      {access.format === "hybrid" && <label>{text.format}<NativeSelect value={row.mode} onChange={e => edit(row.id, { mode: e.target.value as Row["mode"] })}>
        <option value="hall">{text.hall}</option><option value="online">{text.online}</option></NativeSelect></label>}
      {rows.length > 1 && <Button className="justify-self-start" variant="ghost" type="button" aria-label={`${text.removeParticipant} ${i + 1}`} onClick={() => { setRows(rows.filter(r => r.id !== row.id)); setError(""); }}>{text.remove}</Button>}
    </fieldset>)}
    {access.price !== null && <p className="border-t border-border pt-3 text-lg font-semibold tabular-nums" aria-live="polite">{text.total}: {(Number(access.price.replace(".", "")) * rows.length / 100)
      .toLocaleString(lang === "en" ? "en-GB" : "ru-RU", { style: "currency", currency: "RUB" })}</p>}
    <div className="flex flex-wrap gap-2"><Button variant="outline" type="button" disabled={pending || unresolved || rows.length >= 10} onClick={() => setRows([...rows, emptyRow(nextId.current++)])}>{text.add}</Button>
      <Button type="submit" disabled={pending}>{pending ? text.sending : access.price === null ? text.confirm : text.pay}</Button></div>
    {error && <p className="border-s-2 border-destructive ps-3 text-destructive" role="alert">{error}</p>}
  </form></dialog></>;
}
