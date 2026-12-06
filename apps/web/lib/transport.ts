import type { RequestConfig as FetchConfig } from "@kubb/plugin-client/clients/fetch";

export type RequestConfig<T = unknown> = Omit<FetchConfig<T>, "headers"> &
  Pick<RequestInit, "cache" | "redirect"> & { headers?: Record<string, string> };
export type ResponseErrorConfig<T> = T;

export function browserConfig(origin: string, signal: AbortSignal) {
  return {
    baseURL: `${origin}/api/v1`,
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal,
  } as const;
}

// Тело остаётся непрочитанным: потребитель сначала проверяет статус, затем выбирает JSON или CSV.
export default async function request<T, E = unknown, D = unknown>({
  baseURL,
  url,
  params,
  data,
  ...init
}: RequestConfig<D>) {
  const target = new URL(`${baseURL}${url}`);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) target.searchParams.set(key, String(value));
  }
  const headers = new Headers(init.headers);
  if (data !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(target.href, { ...init, headers, body: JSON.stringify(data) });
  return response as Omit<Response, "json" | "ok"> &
    ({ ok: true; json(): Promise<T> } | { ok: false; json(): Promise<E> });
}
