import { Button } from "@/components/ui/button";
import type { Participant } from "../api/organizer-events";
import type { PublicLang } from "../../../app/events";

export function ParticipantsView({ rows, hasMore, loading, loadMore, lang, canCancel, canceling, cancelRegistration }: {
  rows: Participant[]; hasMore: boolean; loading: boolean; loadMore: () => void; lang: PublicLang;
  canCancel: boolean; canceling: string | null; cancelRegistration: (id: string) => void;
}) {
  const en = lang === "en";
  return <>
    {rows.length > 0 && <div className="my-4 min-w-0 max-w-full overflow-x-auto border border-border" role="region" aria-label={en ? "Participants" : "Участники"} tabIndex={0}>
      <table className="w-full min-w-[36rem] border-collapse text-start">
        <thead><tr>{(en ? ["Name", "Email", "Status", "Registration date"] : ["Имя", "Электронная почта", "Статус", "Дата записи"]).map(label =>
          <th key={label} scope="col" className="bg-muted px-3 py-2.5 text-start align-top whitespace-nowrap">{label}</th>)}
          {canCancel && <th scope="col" className="bg-muted px-3 py-2.5 text-start align-top whitespace-nowrap">{en ? "Action" : "Действие"}</th>}
        </tr></thead>
        <tbody className="[&_td]:border-t [&_td]:border-border [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_td]:wrap-anywhere">{rows.map(row => <tr key={row.id}>
          <td>{row.name}</td><td>{row.email}</td><td>{en ? (row.status === "Отменена" ? "Canceled" : "Confirmed") : row.status}</td><td>{row.date}</td>
          {canCancel && <td><Button type="button" variant="outline" disabled={canceling !== null}
            onClick={() => { if (window.confirm(en ? "Cancel this registration?" : "Отменить эту запись?")) cancelRegistration(row.id); }}>
            {canceling === row.id ? (en ? "Canceling…" : "Отменяем…") : (en ? "Cancel" : "Отменить")}
          </Button></td>}
        </tr>)}</tbody>
      </table>
    </div>}
    {loading ? <p className="my-4! text-muted-foreground" role="status">{en ? "Loading participants…" : "Загружаем участников…"}</p> :
      rows.length === 0 && <p className="my-4! text-muted-foreground">{en ? "No participants." : "Участников нет."}</p>}
    {hasMore && <Button variant="outline" type="button" disabled={loading} onClick={loadMore}>{en ? "Show more" : "Показать ещё"}</Button>}
  </>;
}
