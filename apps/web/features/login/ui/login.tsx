import Head from "next/head";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function Login({ apiOrigin, returnPath }: { apiOrigin: string | null; returnPath: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !apiOrigin) return;
    const values = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const response = await fetch(`${apiOrigin}/api/v1/sessions/browser`, {
        method: "POST", credentials: "include", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ email: values.get("email"), password: values.get("password") }),
      });
      if (response.status === 204) {
        window.location.replace(returnPath);
        return;
      }
      setError(response.status === 401 ? "Проверьте email, пароль и подтверждение адреса." : "Не удалось войти. Попробуйте ещё раз.");
    } catch {
      setError("Не удалось войти. Попробуйте ещё раз.");
    }
    setPending(false);
  }
  const message = apiOrigin ? error : "Вход временно недоступен.";
  return (
    <main>
      <Head><title>Вход | EventHub</title></Head>
      <div className="mx-auto max-w-sm">
        <a href={returnPath} className="inline-flex min-h-11 items-center underline">Назад</a>
        <h1>Вход</h1>
        {apiOrigin && (
          <form className="grid gap-5" method="post" onSubmit={submit}>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Email</span>
              <Input type="email" name="email" autoComplete="username" required />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-semibold">Пароль</span>
              <Input type="password" name="password" autoComplete="current-password" required />
            </label>
            <Button disabled={pending} type="submit">{pending ? "Входим…" : "Войти"}</Button>
          </form>
        )}
        {message && (
          <div role="alert" className="mt-4 border-s-2 border-destructive bg-card px-4 py-3 text-destructive">
            {message}
          </div>
        )}
      </div>
    </main>
  );
}
