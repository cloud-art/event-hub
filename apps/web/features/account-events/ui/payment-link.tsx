import { useEffect, useRef, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { createPaidCheckout, getAccountEvent } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { personalState } from "../model/personal-state";
import type { PublicLang } from "../../../app/events";

export function PaymentLink({
  origin,
  id,
  groupId,
  accountPath,
  lang,
}: {
  origin: string;
  id: string;
  groupId: string;
  accountPath: string;
  lang: PublicLang;
}) {
  const active = useRef<AbortController | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const stop = () => {
      active.current?.abort();
      active.current = null;
    };
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("pagehide", stop);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("pagehide", stop);
    };
  }, [origin, id, groupId]);
  return (
    <>
      <a
        className={buttonVariants()}
        href={accountPath}
        onClick={async (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          if (active.current || document.hidden) return;
          const request = new AbortController();
          active.current = request;
          setFailed(false);
          try {
            const readGroup = () =>
              getAccountEvent(
                encodeURIComponent(id),
                browserConfig(origin, AbortSignal.any([request.signal, AbortSignal.timeout(8000)])),
              );
            const response = await readGroup();
            let destination = accountPath;
            if (response.ok) {
              const holds = personalState(await response.json()).holds;
              const hold = holds?.find((item) => item.id === groupId);
              if (hold?.status === "awaiting_payment" && hold.paymentUrl)
                destination = hold.paymentUrl;
              else if (hold?.status === "awaiting_payment" && hold.startPayment) {
                const reply = await createPaidCheckout(
                  encodeURIComponent(id),
                  { participants: hold.startPayment.participants },
                  {
                    "Idempotency-Key": hold.startPayment.key,
                    "Accept-Language": lang,
                    Accept: "application/vnd.eventhub.checkout+json",
                  },
                  browserConfig(
                    origin,
                    AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
                  ),
                );
                if (!reply.ok) throw new Error();
                const result = await reply.json();
                if (result.groupId !== groupId) throw new Error();
                if (result.status === "awaiting_payment") {
                  const updated = await readGroup();
                  if (updated.ok) {
                    const current = personalState(await updated.json()).holds?.find(
                      (item) => item.id === groupId,
                    );
                    if (current?.status === "awaiting_payment" && current.paymentUrl)
                      destination = current.paymentUrl;
                  } else if (![401, 403, 404].includes(updated.status)) throw new Error();
                }
              }
            } else if (![401, 403, 404].includes(response.status)) throw new Error();
            if (!request.signal.aborted && !document.hidden) location.assign(destination);
          } catch {
            if (!request.signal.aborted) setFailed(true);
          } finally {
            if (active.current === request) active.current = null;
          }
        }}
      >
        {lang === "en" ? "Continue to payment" : "Перейти к оплате"}
      </a>
      {failed && (
        <span className="block" role="alert">
          {lang === "en"
            ? "Could not check the reservation. Please try again."
            : "Не удалось проверить бронь. Попробуйте ещё раз."}
        </span>
      )}
    </>
  );
}
