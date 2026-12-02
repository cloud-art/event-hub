import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

type Format = "onsite" | "online" | "hybrid";
type Row = { id: number; name: string; email: string; mode: "hall" | "online" };
const emptyRow = (id: number): Row => ({ id, name: "", email: "", mode: "hall" });

export function Registration({ endpoint, returnTo }: { endpoint: string; returnTo: string }) {
  const [access, setAccess] = useState<Format | "guest" | null>(null);
  const [rows, setRows] = useState([emptyRow(0)]);
  const [pending, setPending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const nextId = useRef(1);
  const command = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const r = await fetch(`${endpoint}/registration-access`, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(8000) });
        const data = r.ok ? await r.json() : null;
        if (active) setAccess(r.status === 401 ? "guest" : data?.available && ["onsite", "online", "hybrid"].includes(data.format) ? data.format : null);
      } catch { if (active) setAccess(null); }
    }
    void load();
    return () => { active = false; };
  }, [endpoint]);
  function edit(id: number, patch: Partial<Row>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...patch } : row));
    setError("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const participants = rows.map(row => ({ name: row.name.trim(), email: row.email.trim(), mode: access === "online" ? "online" : row.mode }));
    for (const [i, person] of participants.entries()) {
      const message = !person.name ? "Введите имя." : participants.slice(0, i).some(p => p.email === person.email) ? "Этот email уже указан." : "";
      if (message) {
        setError(`Участник ${i + 1}: ${message}`);
        e.currentTarget.querySelector<HTMLInputElement>(`[name="${person.name ? "email" : "name"}-${rows[i].id}"]`)?.focus();
        return;
      }
    }
    const body = JSON.stringify({ participants });
    if (command.current?.body !== body) command.current = { body, key: Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("") };
    setPending(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}/registrations`, { method: "POST", credentials: "include", cache: "no-store",
        redirect: "error", headers: { "Content-Type": "application/json", "Idempotency-Key": command.current.key }, body, signal: AbortSignal.timeout(10000) });
      const data = await response.json();
      if (response.ok && data.status === "confirmed" && data.groupId) { setConfirmed(true); return; }
      if (response.status === 401) { setAccess("guest"); return; }
      const messages: Record<string, string> = { duplicate: "Один из участников уже записан.", insufficient: "Нет свободных мест.",
        group_limit: "На это мероприятие можно записать не более 10 участников. В лимит входят все ваши действующие записи и брони, включая ваше место.",
        registration_closed: "Запись закрыта.", invalid_participants: "Проверьте данные участников.", unsupported_mode: "Выбранный формат недоступен.",
        registration_unavailable: "Запись недоступна.", rate_limited: "Слишком много попыток. Попробуйте позже." };
      setError(messages[data.error] ?? "Не удалось подтвердить запись. Повторите отправку.");
    } catch { setError("Подтверждение не получено. Повторите отправку той же группы."); }
    finally { setPending(false); }
  }
  if (!access) return null;
  if (access === "guest") return <Link href={{ pathname: "/login", query: { returnTo } }}>Войти</Link>;
  if (confirmed) return <p role="status">Запись подтверждена. Участников: {rows.length}.</p>;
  return <form className="registration" onSubmit={submit}>
    <h2>Бесплатная запись</h2>
    {rows.map((row, i) => <fieldset key={row.id} disabled={pending}><legend>Участник {i + 1}</legend>
      <label>Имя<input required name={`name-${row.id}`} value={row.name} onChange={e => edit(row.id, { name: e.target.value })} /></label>
      <label>Email<input required type="email" name={`email-${row.id}`} value={row.email} onChange={e => edit(row.id, { email: e.target.value })} /></label>
      {access === "hybrid" && <label>Формат<select value={row.mode} onChange={e => edit(row.id, { mode: e.target.value as Row["mode"] })}>
        <option value="hall">В зале</option><option value="online">Онлайн</option></select></label>}
      {rows.length > 1 && <button type="button" aria-label={`Удалить участника ${i + 1}`} onClick={() => { setRows(rows.filter(r => r.id !== row.id)); setError(""); }}>Удалить</button>}
    </fieldset>)}
    <div><button type="button" disabled={pending || rows.length >= 10} onClick={() => setRows([...rows, emptyRow(nextId.current++)])}>Добавить участника</button>
      <button type="submit" disabled={pending}>{pending ? "Отправляем…" : "Подтвердить запись"}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}
