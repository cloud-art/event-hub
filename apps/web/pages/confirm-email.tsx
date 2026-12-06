import { Alert } from "@/components/ui/alert";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import { useEffect, useRef, useState } from "react";
import { AccountEntry } from "@/features/login/ui/account-entry";
import { loginProps } from "@/features/login/server";
import { Button } from "@/components/ui/button";

export async function getServerSideProps(ctx: GetServerSidePropsContext) {
  ctx.res.setHeader("Referrer-Policy", "no-referrer");
  return loginProps(ctx);
}

export default function ConfirmEmail({
  event,
  lang,
  returnPath,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const en = lang === "en";
  const [state, setState] = useState<
    "loading" | "ready" | "pending" | "invalid" | "error" | "done"
  >("loading");
  const token = useRef("");
  useEffect(() => {
    token.current ||= location.hash.slice(1);
    if (location.hash) history.replaceState(history.state, "", location.pathname + location.search);
    setState(/^[a-f0-9]{64}$/.test(token.current) ? "ready" : "invalid");
  }, []);
  async function confirm() {
    if (state !== "ready" && state !== "error") return;
    setState("pending");
    try {
      const r = await fetch("/api/accounts/confirm-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.current }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (r.status === 204 || r.status === 400) token.current = "";
      setState(r.status === 204 ? "done" : r.status === 400 ? "invalid" : "error");
    } catch {
      setState("error");
    }
  }
  return (
    <AccountEntry
      event={event}
      lang={lang}
      returnPath={returnPath}
      title={en ? "Email verification" : "Подтверждение email"}
    >
      {state === "invalid" ? (
        <Alert as="p">
          {en ? "This link is invalid or has expired." : "Ссылка недействительна или устарела."}
        </Alert>
      ) : state === "done" ? (
        <p role="status">{en ? "Email verified." : "Email подтверждён."}</p>
      ) : (
        <>
          <Button
            type="button"
            disabled={state === "pending" || state === "loading"}
            onClick={confirm}
          >
            {en ? "Verify email" : "Подтвердить email"}
          </Button>
          {state === "error" && (
            <Alert as="p">
              {en
                ? "Could not verify email. Please try again."
                : "Не удалось подтвердить email. Попробуйте ещё раз."}
            </Alert>
          )}
        </>
      )}
      <p>
        <a href={`/login?${new URLSearchParams({ lang, returnTo: returnPath })}`}>
          {en ? "Sign in" : "Войти"}
        </a>
      </p>
    </AccountEntry>
  );
}
