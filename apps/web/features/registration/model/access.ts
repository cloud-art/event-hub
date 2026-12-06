import { getAccountEvent, registrationAccess } from "@/lib/generated/clients";
import type { RegistrationAccess200 } from "@/lib/generated/types";
import type { RequestConfig } from "@/lib/transport";

type Access =
  | { format: NonNullable<RegistrationAccess200["format"]>; price: string | null }
  | "guest"
  | "closed"
  | "denied"
  | "error";
export type RegistrationState = {
  access: Access;
  bookerEmail: string;
  closedReason: string;
  hasRecord: boolean;
};
export const guestRegistration: RegistrationState = {
  access: "guest",
  bookerEmail: "",
  closedReason: "",
  hasRecord: false,
};

export async function readRegistration(
  id: string,
  config: Partial<RequestConfig>,
): Promise<RegistrationState> {
  const result: RegistrationState = { ...guestRegistration, access: "error" };
  try {
    const response = await registrationAccess(encodeURIComponent(id), config);
    if (response.status === 401) return guestRegistration;
    if (response.status === 403) return { ...result, access: "denied" };
    if (!response.ok) return result;
    const data = await response.json();
    if (data.available === false) {
      result.access = "closed";
      result.closedReason = data.reason ?? "";
    } else if (
      data.available &&
      data.format &&
      ["online", "onsite", "hybrid"].includes(data.format)
    ) {
      if (data.kind === undefined) result.access = { format: data.format, price: null };
      else if (
        data.kind === "paid" &&
        typeof data.price === "string" &&
        /^\d{1,9}\.\d{2}$/.test(data.price)
      )
        result.access = { format: data.format, price: data.price };
      else return result;
      if (
        typeof data.bookerEmail === "string" &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.bookerEmail)
      )
        result.bookerEmail = data.bookerEmail;
    } else return result;
    const own = await getAccountEvent(encodeURIComponent(id), config);
    const record = own.ok ? await own.json() : null;
    result.hasRecord = record?.isParticipant === true || record?.isBooker === true;
  } catch {
    /* Недоступность кабинета не отменяет уже проверенный доступ к записи. */
  }
  return result;
}
