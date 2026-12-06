import { FileDown } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { organizerApi, OrganizerRequestError, type ExportJob } from "../api/organizer-events";
import { ParticipantsView } from "./participants-view";
import type { PublicLang } from "../../../app/events";

type ParticipantsProps = {
  origin: string;
  id: string;
  cancelled: boolean;
  q: string;
  canCancel: boolean;
  onError: (error: unknown) => void;
  lang: PublicLang;
};

export function Participants(props: ParticipantsProps) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <ParticipantList {...props} />
    </QueryClientProvider>
  );
}

function ParticipantList({
  origin,
  id,
  cancelled,
  q,
  canCancel,
  onError,
  lang,
}: ParticipantsProps) {
  const en = lang === "en";
  const scope = useRef<AbortController | null>(null);
  const client = useQueryClient();
  const queryKey = ["participants", origin, id, cancelled, q];
  const pages = useInfiniteQuery({
    queryKey,
    enabled: Boolean(id),
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      organizerApi(origin, signal).participants(id, pageParam, cancelled, q || undefined),
    getNextPageParam: (last, _pages, offset) => (last.hasMore ? offset + 100 : undefined),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const loading = pages.isPending || pages.isFetching;
  const [job, setJob] = useState<ExportJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [canceling, setCanceling] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const fail = useCallback(
    (signal: AbortSignal, error: unknown) => {
      if (signal.aborted) return;
      scope.current?.abort();
      onError(error);
    },
    [onError],
  );

  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (pages.isError) fail(scope.current!.signal, pages.error);
  }, [pages.isError, pages.error, fail]);

  useEffect(() => {
    if (job?.state !== "queued") return;
    const signal = scope.current!.signal;
    const timer = setTimeout(async () => {
      try {
        const next = await organizerApi(origin, signal).status(id, job.id);
        if (signal.aborted) return;
        setJob(next);
      } catch (error) {
        fail(signal, error);
      }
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
        const next = await api.start(id, cancelled, q || undefined);
        if (signal.aborted) return;
        setJob(next);
      }
    } catch (error) {
      fail(signal, error);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function cancelRegistration(registration: string) {
    if (canceling) return;
    const signal = scope.current!.signal;
    setCanceling(registration);
    setNotice("");
    try {
      const response = await organizerApi(origin, signal).cancel(id, registration);
      if (signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        fail(signal, new OrganizerRequestError(response.status));
      } else if (response.status === 409) {
        setNotice(en ? "The cancellation deadline has passed." : "Срок отмены записи истёк.");
      } else if (response.status === 404) {
        setNotice(en ? "Registration is unavailable." : "Запись недоступна.");
      } else if (response.status === 204) {
        await client.invalidateQueries({ queryKey, exact: true });
        if (signal.aborted) return;
        setNotice(en ? "Registration canceled." : "Запись отменена.");
      } else {
        throw new Error();
      }
    } catch {
      if (!signal.aborted)
        setNotice(
          en
            ? "Could not cancel registration. Please try again."
            : "Не удалось отменить запись. Повторите попытку.",
        );
    } finally {
      if (!signal.aborted) setCanceling(null);
    }
  }
  if (pages.isError) return null;
  return (
    <>
      <Button
        className="min-w-40 min-[851px]:ms-auto"
        variant="outline"
        disabled={busy || job?.state === "queued" || loading}
        onClick={exportFile}
      >
        <FileDown aria-hidden="true" className="size-4 shrink-0" />
        {job?.state === "ready"
          ? en
            ? "Download CSV"
            : "Скачать CSV"
          : en
            ? "Prepare CSV"
            : "Подготовить CSV"}
      </Button>
      <div className="min-w-0 basis-full">
        {notice && (
          <p className="my-4 text-destructive" role="alert">
            {notice}
          </p>
        )}
        {job?.state === "queued" && <Spinner label={en ? "Preparing file" : "Готовим файл"} />}
        {job?.state === "ready" && <p role="status">{en ? "File ready." : "Файл готов."}</p>}
        {job?.state === "failed" && (
          <p role="alert" className="text-destructive">
            {en ? "Could not prepare file." : "Не удалось подготовить файл."}
          </p>
        )}
        <ParticipantsView
          rows={pages.data?.pages.flatMap((page) => page.participants) ?? []}
          total={pages.data?.pages.at(-1)?.total}
          cancelledTotal={cancelled ? pages.data?.pages.at(-1)?.cancelledTotal : undefined}
          hasMore={pages.hasNextPage}
          loading={loading}
          lang={lang}
          canCancel={canCancel}
          canceling={canceling}
          cancelRegistration={cancelRegistration}
          loadMore={() => {
            void pages.fetchNextPage({ cancelRefetch: false });
          }}
        />
      </div>
    </>
  );
}
