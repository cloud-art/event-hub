import { Alert } from "@/components/ui/alert";
import { AccountEntry } from "@/features/login/ui/account-entry";
import type { InferGetServerSidePropsType } from "next";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { loginProps } from "@/features/login/server";

export const getServerSideProps = loginProps;

export default function Register({
  apiOrigin,
  returnPath,
  lang,
  event,
}: InferGetServerSidePropsType<typeof loginProps>) {
  const en = lang === "en";
  const [state, setState] = useState<"idle" | "pending" | "accepted" | "error">("idle");
  const title = en ? "Create an account" : "Создать аккаунт";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "pending") return;
    const values = new FormData(event.currentTarget);
    setState("pending");
    try {
      const response = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: values.get("email"),
          password: values.get("password"),
          lang,
          returnTo: returnPath,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      setState(response.status === 202 ? "accepted" : "error");
    } catch {
      setState("error");
    }
  }
  return (
    <AccountEntry event={event} lang={lang} returnPath={returnPath} title={title}>
      {!apiOrigin ? (
        <Alert as="p">
          {en ? "Registration is temporarily unavailable." : "Регистрация временно недоступна."}
        </Alert>
      ) : state === "accepted" ? (
        <p role="status">
          {en
            ? "Check your email to confirm your address."
            : "Проверьте почту для подтверждения адреса."}
        </p>
      ) : (
        <form className="grid gap-5" method="post" onSubmit={submit}>
          <Field className="gap-2">
            <FieldLabel className="text-sm font-semibold">Email</FieldLabel>
            <Input required type="email" name="email" autoComplete="email" />
          </Field>
          <Field className="gap-2">
            <FieldLabel className="text-sm font-semibold">{en ? "Password" : "Пароль"}</FieldLabel>
            <Input required type="password" name="password" autoComplete="new-password" />
          </Field>
          <Button
            type="submit"
            disabled={state === "pending"}
            loadingLabel={state === "pending" ? (en ? "Submitting" : "Отправляем") : undefined}
          >
            {title}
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
        className="inline-flex min-h-11 items-center underline"
        href={`/login?${new URLSearchParams({ lang, returnTo: returnPath })}`}
      >
        {en ? "Sign in" : "Войти"}
      </a>
    </AccountEntry>
  );
}
