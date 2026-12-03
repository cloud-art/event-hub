import { Button } from "@/components/ui/button";
import type { Participant } from "../api/organizer-events";

export function ParticipantsView({ rows, hasMore, loading, loadMore }: {
  rows: Participant[]; hasMore: boolean; loading: boolean; loadMore: () => void;
}) {
  return <>
    {rows.length > 0 && <div className="my-4 min-w-0 max-w-full overflow-x-auto border border-border" role="region" aria-label="Участники" tabIndex={0}>
      <table className="w-full min-w-[36rem] border-collapse text-start">
        <thead><tr>{["Имя", "Электронная почта", "Статус", "Дата записи"].map(label =>
          <th key={label} scope="col" className="bg-muted px-3 py-2.5 text-start align-top whitespace-nowrap">{label}</th>)}</tr></thead>
        <tbody className="[&_td]:border-t [&_td]:border-border [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_td]:wrap-anywhere">{rows.map((row, i) => <tr key={i}>
          <td>{row.name}</td><td>{row.email}</td><td>{row.status}</td><td>{row.date}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {loading ? <p className="my-4! text-muted-foreground" role="status">Загружаем участников…</p> :
      rows.length === 0 && <p className="my-4! text-muted-foreground">Участников нет.</p>}
    {hasMore && <Button variant="outline" type="button" disabled={loading} onClick={loadMore}>Показать ещё</Button>}
  </>;
}
