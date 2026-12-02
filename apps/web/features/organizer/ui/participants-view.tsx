import type { Participant } from "../api/organizer-events";

export function ParticipantsView({ rows, hasMore, loading, loadMore }: {
  rows: Participant[]; hasMore: boolean; loading: boolean; loadMore: () => void;
}) {
  return <>
    {rows.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left">
      <thead><tr>{["Имя", "Электронная почта", "Статус", "Дата записи"].map(label =>
        <th key={label} scope="col" className="pr-3">{label}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>
        <td>{row.name}</td><td>{row.email}</td><td>{row.status}</td><td>{row.date}</td>
      </tr>)}</tbody>
    </table></div>}
    {loading ? <p role="status">Загружаем участников…</p> : rows.length === 0 && <p>Участников нет.</p>}
    {hasMore && <button className="account-action" disabled={loading} onClick={loadMore}>Показать ещё</button>}
  </>;
}
