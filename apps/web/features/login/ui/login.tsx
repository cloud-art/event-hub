import Head from "next/head";
import { useState, type FormEvent } from "react";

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
  return <main><Head><title>Вход | EventHub</title></Head>
    <a href={returnPath}>Назад</a><h1>Вход</h1>
    {apiOrigin ? <form className="login-form" method="post" onSubmit={submit}>
      <label>Email<input type="email" name="email" autoComplete="username" required /></label>
      <label>Пароль<input type="password" name="password" autoComplete="current-password" required /></label>
      <button disabled={pending} type="submit">{pending ? "Входим…" : "Войти"}</button>
      {error && <p role="alert">{error}</p>}
    </form> : <p role="alert">Вход временно недоступен.</p>}
  </main>;
}
