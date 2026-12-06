import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Spinner } from "@/components/ui/spinner";
import { AlertDialog, DialogContent } from "@/components/ui/dialog";
import { useState } from "react";
import type { Participant } from "../api/organizer-events";
import type { PublicLang } from "../../../app/events";

export function ParticipantsView({
  rows,
  total,
  cancelledTotal,
  hasMore,
  loading,
  loadMore,
  lang,
  canCancel,
  canceling,
  cancelRegistration,
}: {
  total?: number;
  cancelledTotal?: number;
  rows: Participant[];
  hasMore: boolean;
  loading: boolean;
  loadMore: () => void;
  lang: PublicLang;
  canCancel: boolean;
  canceling: string | null;
  cancelRegistration: (id: string) => void;
}) {
  const en = lang === "en";
  const [selected, setSelected] = useState<string | null>(null);
  const canConfirm =
    canCancel && rows.some((row) => row.id === selected && row.status !== "Отменена");
  return (
    <>
      {!loading && rows.length > 0 && (
        <p
          className="mt-2 mb-1 basis-full border-t border-border pt-3 text-muted-foreground"
          role="status"
        >
          {en ? "Showing" : "Показано"} {rows.length}
          {total !== undefined && total >= rows.length && (
            <>
              {" "}
              {en ? "of" : "из"} {total}
              {cancelledTotal !== undefined &&
                cancelledTotal <= total &&
                `, ${en ? "including canceled" : "из них отменённых"}: ${cancelledTotal}`}
            </>
          )}
        </p>
      )}
      <div
        className="mb-4 w-full min-w-0 overflow-x-auto"
        role="region"
        aria-label={en ? "Participants" : "Участники"}
        tabIndex={0}
      >
        <Table className="max-[680px]:block">
          <TableHeader className="max-[680px]:sr-only">
            <TableRow>
              {(en
                ? ["Name", "Email", "Status", "Registration date"]
                : ["Имя", "Email", "Статус", "Дата записи"]
              ).map((label) => (
                <TableHead key={label} scope="col">
                  {label}
                </TableHead>
              ))}
              {canCancel && <TableHead scope="col">{en ? "Action" : "Действие"}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody className="max-[680px]:block [&_td]:wrap-anywhere [&_tr+tr]:border-t [&_tr+tr]:border-border min-[681px]:[&_td]:px-3 min-[681px]:[&_td]:py-[11px] max-[680px]:[&_td:nth-child(even)]:text-muted-foreground max-[680px]:[&_td:nth-child(even)]:leading-[1.45] max-[680px]:[&_td:first-child]:font-[650]">
            {rows.map((row) => (
              <TableRow
                key={row.id}
                className="max-[680px]:grid max-[680px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] max-[680px]:gap-x-3 max-[680px]:gap-y-1 max-[680px]:py-3"
              >
                <TableCell className="max-[680px]:font-semibold">{row.name}</TableCell>
                <TableCell className="max-[680px]:col-start-1 max-[680px]:row-start-2 max-[680px]:text-sm">
                  {row.email}
                </TableCell>
                <TableCell className="max-[680px]:col-start-2 max-[680px]:row-start-1">
                  <Badge
                    variant={row.status === "Отменена" ? "destructive" : "success"}
                    className="inline-block py-[3px] text-sm leading-[1.35] font-[550] max-[680px]:text-[.8125rem]"
                  >
                    {row.status === "Отменена"
                      ? en
                        ? "Registration canceled"
                        : "Запись отменена"
                      : en
                        ? "Registration confirmed"
                        : "Запись подтверждена"}
                  </Badge>
                </TableCell>
                <TableCell className="max-[680px]:text-sm">
                  {row.date && (
                    <>
                      <span className="min-[681px]:hidden">
                        {en ? "Registration date: " : "Дата записи: "}
                      </span>
                      {row.date}
                    </>
                  )}
                </TableCell>
                {canCancel && (
                  <TableCell>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={canceling !== null || row.status === "Отменена"}
                      loadingLabel={
                        canceling === row.id ? (en ? "Canceling" : "Отменяем") : undefined
                      }
                      onClick={() => setSelected(row.id)}
                    >
                      {en ? "Cancel" : "Отменить"}
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
            {(loading || rows.length === 0) && (
              <TableRow className="max-[680px]:block">
                <TableCell
                  colSpan={canCancel ? 5 : 4}
                  className="py-4 text-center text-muted-foreground max-[680px]:block"
                >
                  {loading ? (
                    <Spinner label={en ? "Loading participants" : "Загружаем участников"} />
                  ) : (
                    <Empty>{en ? "No participants." : "Участников нет."}</Empty>
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {hasMore && (
        <Button variant="outline" type="button" disabled={loading} onClick={loadMore}>
          {en ? "Show more" : "Показать ещё"}
        </Button>
      )}
      <AlertDialog.Root
        open={canConfirm}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent>
          <AlertDialog.Title>
            {en ? "Cancel this registration?" : "Отменить эту запись?"}
          </AlertDialog.Title>
          <div className="mt-5 flex flex-wrap gap-2">
            <AlertDialog.Close render={<Button type="button" variant="outline" />}>
              {en ? "Keep registration" : "Оставить запись"}
            </AlertDialog.Close>
            <Button
              type="button"
              variant="destructive"
              disabled={!canConfirm || canceling !== null}
              onClick={() => {
                if (canConfirm && selected !== null) cancelRegistration(selected);
                setSelected(null);
              }}
            >
              {en ? "Confirm cancellation" : "Подтвердить отмену"}
            </Button>
          </div>
        </DialogContent>
      </AlertDialog.Root>
    </>
  );
}
