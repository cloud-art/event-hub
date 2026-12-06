import { Alert } from "@/components/ui/alert";
import type { GetServerSidePropsContext, InferGetServerSidePropsType } from "next";
import Head from "next/head";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { AccountEntry } from "@/features/login/ui/account-entry";
import { loginProps, recoveryPaths } from "@/features/login/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import request, { browserConfig } from "@/lib/transport";

export async function getServerSideProps(context: GetServerSidePropsContext) {
  context.res.setHeader("Referrer-Policy", "no-referrer");
  const { props } = await loginProps(context);
  return { props: { ...props, reset: context.query.step === "reset", paths: recoveryPaths() } };
}

export default function Recover({
  event,
  lang,
  returnPath,
  reset,
  paths,
  apiOrigin,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const en = lang === "en";
  const [state, setState] = useState<"idle" | "pending" | "done" | "error" | "invalid">("idle");
  const token = useRef("");
  const [ready, setReady] = useState(false);
  const mountPage = useCallback(
    (link: HTMLAnchorElement | null) => {
      if (!link) return;
      setReady(true);
      if (!reset) return;
      token.current ||= new URLSearchParams(location.hash.slice(1)).get("token") ?? "";
      if (location.hash)
        history.replaceState(history.state, "", location.pathname + location.search);
      if (!token.current) setState("invalid");
    },
    [reset],
  );
  const title = reset
    ? en
      ? "New password"
      : "Новый пароль"
    : en
      ? "Recover access"
      : "Восстановить доступ";
  const query = new URLSearchParams({ lang, returnTo: returnPath });
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!paths || !apiOrigin || state === "pending" || (reset && !token.current)) return;
    const data = new FormData(e.currentTarget);
    setState("pending");
    try {
      const response = await request({
        ...browserConfig(apiOrigin, AbortSignal.timeout(10000)),
        method: "POST",
        url: reset ? paths.reset : paths.request,
        data: reset
          ? { token: token.current, password: data.get("password") }
          : { email: data.get("email"), lang, returnTo: returnPath },
      });
      if (response.status === (reset ? 204 : 202)) {
        token.current = "";
        if (reset) window.dispatchEvent(new Event("eventhub:session-changed"));
        setState("done");
      } else setState(reset && [400, 410].includes(response.status) ? "invalid" : "error");
    } catch {
      setState("error");
    }
  }
  return (
    <AccountEntry event={event} lang={lang} returnPath={returnPath} title={title}>
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      {!paths || !apiOrigin ? (
        <p role="status">
          {en ? "Password recovery is unavailable." : "Восстановление пароля недоступно."}
        </p>
      ) : state === "invalid" ? (
        <>
          <Alert as="p">
            {en ? "This link is invalid or has expired." : "Ссылка недействительна или устарела."}
          </Alert>
          <a href={`/recover?${query}`}>{en ? "Request another link" : "Запросить новую ссылку"}</a>
        </>
      ) : state === "done" ? (
        <p role="status">
          {reset
            ? en
              ? "Your password has been changed."
              : "Пароль изменён."
            : en
              ? "If the account exists, check your email for a recovery link."
              : "Если аккаунт существует, ссылка для восстановления придёт на почту."}
        </p>
      ) : (
        <form method="post" className="grid gap-5" onSubmit={submit}>
          {reset ? (
            <Field className="gap-2">
              <FieldLabel>{title}</FieldLabel>
              <Input name="password" autoComplete="new-password" type="password" required />
            </Field>
          ) : (
            <Field className="gap-2">
              <FieldLabel>Email</FieldLabel>
              <Input name="email" autoComplete="email" type="email" required />
            </Field>
          )}
          <Button
            type="submit"
            disabled={!ready || state === "pending"}
            loadingLabel={state === "pending" ? (en ? "Submitting" : "Отправляем") : undefined}
          >
            {reset
              ? en
                ? "Change password"
                : "Изменить пароль"
              : en
                ? "Send link"
                : "Отправить ссылку"}
          </Button>
          {state === "error" && (
            <Alert as="p">
              {en
                ? "Could not confirm submission. Please try again."
                : "Не удалось подтвердить отправку. Попробуйте ещё раз."}
            </Alert>
          )}
        </form>
      )}
      <a
        ref={mountPage}
        className="inline-flex min-h-11 items-center underline"
        href={`/login?${query}`}
      >
        {en ? "Return to sign in" : "Вернуться ко входу"}
      </a>
    </AccountEntry>
  );
}
