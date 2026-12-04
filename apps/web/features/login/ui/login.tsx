import Head from "next/head";
import { loginBrowser } from "@/lib/generated/clients";
import { browserConfig } from "@/lib/transport";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PublicLang } from "../../../app/events";

export function Login({ apiOrigin, returnPath, lang }: { apiOrigin: string | null; returnPath: string; lang: PublicLang }) {
  const en = lang === "en";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !apiOrigin) return;
    const values = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const response = await loginBrowser({ email: String(values.get("email")), password: String(values.get("password")) },
        { Origin: location.origin }, browserConfig(apiOrigin, AbortSignal.timeout(10000)));
      if (response.status === 204) {
        window.location.replace(returnPath);
        return;
      }
      setError(response.status === 401
        ? (en ? "Check your email, password and email verification." : "Проверьте email, пароль и подтверждение адреса.")
        : (en ? "Could not sign in. Please try again." : "Не удалось войти. Попробуйте ещё раз."));
    } catch {
      setError(en ? "Could not sign in. Please try again." : "Не удалось войти. Попробуйте ещё раз.");
    }
    setPending(false);
  }
  const message = apiOrigin ? error : (en ? "Sign-in is temporarily unavailable." : "Вход временно недоступен.");
  return (
    <main>
      <Head><title>{en ? "Sign in | EventHub" : "Вход | EventHub"}</title></Head>
      <div className="mx-auto max-w-sm">
        <a href={returnPath} className="inline-flex min-h-11 items-center underline">{en ? "Back" : "Назад"}</a>
        <h1>{en ? "Sign in" : "Вход"}</h1>
        {apiOrigin && (
          <form className="grid gap-5" method="post" onSubmit={submit}>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Email</span>
              <Input type="email" name="email" autoComplete="username" required />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">{en ? "Password" : "Пароль"}</span>
              <Input type="password" name="password" autoComplete="current-password" required />
            </label>
            <Button disabled={pending} type="submit">{pending ? (en ? "Signing in…" : "Входим…") : (en ? "Sign in" : "Войти")}</Button>
          </form>
        )}
        {message && (
          <div role="alert" className="mt-4 border-s-2 border-destructive bg-card px-4 py-3 text-destructive">
            {message}
          </div>
        )}
        <a className="inline-flex min-h-11 items-center underline" href={`/register?${new URLSearchParams({ lang, returnTo: returnPath })}`}>
          {en ? "Create an account" : "Создать аккаунт"}
        </a>
      </div>
    </main>
  );
}
