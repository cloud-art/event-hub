import { AccountEntry } from "./account-entry";
import type { InferGetServerSidePropsType } from "next";
import type { loginProps } from "../server";
import { loginBrowser } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";

export function Login({
  apiOrigin,
  returnPath,
  lang,
  event,
  recoveryEnabled,
}: InferGetServerSidePropsType<typeof loginProps>) {
  const en = lang === "en";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !apiOrigin) return;
    const values = new FormData(event.currentTarget);
    const email = values.get("email");
    const password = values.get("password");
    if (typeof email !== "string" || typeof password !== "string") return;
    setPending(true);
    setError("");
    try {
      const response = await loginBrowser(
        { email, password },
        { Origin: location.origin },
        browserConfig(apiOrigin, AbortSignal.timeout(10000)),
      );
      if (response.status === 204) {
        window.location.replace(returnPath);
        return;
      }
      setError(
        response.status === 401
          ? en
            ? "Check your email, password and email verification."
            : "Проверьте email, пароль и подтверждение адреса."
          : en
            ? "Could not sign in. Please try again."
            : "Не удалось войти. Попробуйте ещё раз.",
      );
    } catch {
      setError(
        en ? "Could not sign in. Please try again." : "Не удалось войти. Попробуйте ещё раз.",
      );
    }
    setPending(false);
  }
  const message = apiOrigin
    ? error
    : en
      ? "Sign-in is temporarily unavailable."
      : "Вход временно недоступен.";
  return (
    <AccountEntry event={event} lang={lang} returnPath={returnPath} title={en ? "Sign in" : "Вход"}>
      {event && (
        <p className="mb-4">
          {en
            ? "Sign in to continue registering for this event."
            : "Войдите, чтобы продолжить запись на встречу."}
        </p>
      )}
      {apiOrigin && (
        <form
          className="grid gap-3.5 [&_label>span]:leading-[1.45] [&_label>span]:text-muted-foreground [&_input]:px-2.5"
          method="post"
          onSubmit={submit}
        >
          <Field>
            <FieldLabel className="text-sm font-semibold">Email</FieldLabel>
            <Input type="email" name="email" autoComplete="username" required />
          </Field>
          <Field>
            <FieldLabel className="text-sm font-semibold">{en ? "Password" : "Пароль"}</FieldLabel>
            <Input type="password" name="password" autoComplete="current-password" required />
          </Field>
          <Button
            disabled={pending}
            type="submit"
            loadingLabel={pending ? (en ? "Signing in" : "Входим") : undefined}
          >
            {en ? "Sign in" : "Войти"}
          </Button>
        </form>
      )}
      {message && (
        <div
          role="alert"
          className="mt-4 border-s-2 border-destructive bg-card px-4 py-3 text-destructive"
        >
          {message}
        </div>
      )}
      <a
        className="mt-2 -ms-px inline-flex min-h-11 items-center font-semibold no-underline hover:underline"
        href={`/register?${new URLSearchParams({ lang, returnTo: returnPath })}`}
      >
        {en ? "Create an account" : "Создать аккаунт"}
      </a>
      {apiOrigin && recoveryEnabled && (
        <a
          className="ms-4 inline-flex min-h-11 items-center underline"
          href={`/recover?${new URLSearchParams({ lang, returnTo: returnPath })}`}
        >
          {en ? "Recover access" : "Восстановить доступ"}
        </a>
      )}
    </AccountEntry>
  );
}
