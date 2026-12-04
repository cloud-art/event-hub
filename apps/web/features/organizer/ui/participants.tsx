import { FileDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cancelOrganizerRegistration } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { organizerApi, type ExportJob, type Participant } from "../api/organizer-events";
import { ParticipantsView } from "./participants-view";
import type { PublicLang } from "../../../app/events";

export function Participants({ origin, id, cancelled, canCancel, onError, lang }: {
  origin: string; id: string; cancelled: boolean; canCancel: boolean; onError: (error: unknown) => void; lang: PublicLang;
}) {
  const en = lang === "en";
  const scope = useRef<AbortController | null>(null);
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Participant[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [job, setJob] = useState<ExportJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [canceling, setCanceling] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const fail = useCallback((signal: AbortSignal, error: unknown) => {
    if (signal.aborted) return;
    scope.current?.abort();
    onError(error);
  }, [onError]);

  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const signal = scope.current!.signal;
    organizerApi(origin, signal).participants(id, offset, cancelled).then(page => {
      if (signal.aborted) return;
      setRows(previous => [...previous, ...page.participants]);
      setHasMore(page.hasMore);
      setLoading(false);
    }).catch(error => fail(signal, error));
  }, [origin, id, cancelled, offset, fail]);

  useEffect(() => {
    if (job?.state !== "queued") return;
    const signal = scope.current!.signal;
    const timer = setTimeout(async () => {
      try {
        const next = await organizerApi(origin, signal).status(id, job.id);
        if (signal.aborted) return;
        setJob(next);
      } catch (error) { fail(signal, error); }
    }, 2000);
    return () => clearTimeout(timer);
  }, [job, id, origin, fail]);

  async function exportFile() {
    const signal = scope.current!.signal;
    const api = organizerApi(origin, signal);
    setBusy(true);
    try {
      if (job?.state === "ready") {
        const blob = await api.file(id, job.id);
        if (signal.aborted) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "participants.csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      } else {
        const next = await api.start(id, cancelled);
        if (signal.aborted) return;
        setJob(next);
      }
    } catch (error) { fail(signal, error); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  async function cancelRegistration(registration: string) {
    if (canceling) return;
    setCanceling(registration);
    setNotice("");
    try {
      const response = await cancelOrganizerRegistration(encodeURIComponent(id), encodeURIComponent(registration),
        browserConfig(origin, AbortSignal.timeout(10000)));
      if (response.status === 403) {
        setNotice(en ? "Access denied." : "Доступ закрыт.");
      } else if (response.status === 409) {
        setNotice(en ? "The cancellation deadline has passed." : "Срок отмены записи истёк.");
      } else if (response.status === 404) {
        setNotice(en ? "Registration is unavailable." : "Запись недоступна.");
      } else if (response.status === 204) {
        setRows(current => cancelled
          ? current.map(row => row.id === registration ? { ...row, status: "Отменена" } : row)
          : current.filter(row => row.id !== registration));
        setNotice(en ? "Registration canceled." : "Запись отменена.");
      } else {
        throw new Error();
      }
    } catch {
      setNotice(en ? "Could not cancel registration. Please try again." : "Не удалось отменить запись. Повторите попытку.");
    } finally {
      setCanceling(null);
    }
  }
  return <>
    {notice && <p className="my-4 text-destructive" role="alert">{notice}</p>}
    <ParticipantsView rows={rows} hasMore={hasMore} loading={loading} lang={lang} canCancel={canCancel} canceling={canceling}
      cancelRegistration={cancelRegistration}
      loadMore={() => { setLoading(true); setOffset(offset + 100); }} />
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-4 text-sm text-muted-foreground">
      {job?.state === "queued" && <p role="status">{en ? "Preparing file…" : "Готовим файл…"}</p>}
      {job?.state === "ready" && <p role="status">{en ? "File ready." : "Файл готов."}</p>}
      {job?.state === "failed" && <p role="alert" className="text-destructive">{en ? "Could not prepare file." : "Не удалось подготовить файл."}</p>}
      <Button variant="outline" disabled={busy || job?.state === "queued" || loading} onClick={exportFile}>
        <FileDown aria-hidden="true" className="size-4 shrink-0" />
        {job?.state === "ready" ? (en ? "Download CSV" : "Скачать CSV") : (en ? "Prepare CSV" : "Подготовить CSV")}
      </Button>
    </div>
  </>;
}
