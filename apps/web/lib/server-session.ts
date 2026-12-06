import { getSessionNavigation } from "./generated/clients";
import type { GetSessionNavigation200 } from "./generated/types/GetSessionNavigation";
import { accountApiOrigin } from "./account-api-origin";
import { guestRegistration, readRegistration } from "../features/registration/model/access";

export type HeaderSession = GetSessionNavigation200 | "guest" | "unknown";

// Host-only cookie недоступна Next.js, когда браузер обращается к API на отдельном домене.
function serverSession(host: string | undefined, token: string | undefined) {
  const site = process.env.ACCOUNT_WEB_ORIGIN;
  const api = accountApiOrigin(host);
  if (!site || !api || !host || !process.env.API_BASE_URL) return null;
  const expected = new URL(site);
  if (
    expected.host !== host &&
    !(
      process.env.EVENTHUB_DEV_ALIASES === "1" &&
      expected.hostname === "localhost" &&
      host === `127.0.0.1:${expected.port}`
    )
  )
    return null;
  const apiUrl = new URL(api);
  if (apiUrl.host.split(":")[0] !== host.split(":")[0] || apiUrl.protocol !== expected.protocol)
    return null;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return "guest" as const;
  return {
    baseURL: `${process.env.API_BASE_URL}/api/v1`,
    headers: { Cookie: `__Host-eventhub=${token}`, Origin: `${expected.protocol}//${host}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  } as const;
}

export async function headerSession(
  host: string | undefined,
  token: string | undefined,
): Promise<HeaderSession | null> {
  const config = serverSession(host, token);
  if (config === null || config === "guest") return config;
  try {
    const response = await getSessionNavigation(config);
    if (response.status === 401) return "guest";
    if (response.ok) {
      const { organizer, identity } = await response.json();
      return identity
        ? {
            organizer,
            identity: { email: identity.email, ...(identity.name ? { name: identity.name } : {}) },
          }
        : { organizer };
    }
  } catch {
    /* Не показываем личные данные без подтверждения API. */
  }
  return "unknown";
}

export function registrationSession(
  id: string,
  host: string | undefined,
  token: string | undefined,
) {
  const config = serverSession(host, token);
  return config === null
    ? null
    : config === "guest"
      ? guestRegistration
      : readRegistration(id, config);
}
