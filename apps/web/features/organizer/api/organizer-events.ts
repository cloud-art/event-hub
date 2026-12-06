import {
  listOrganizerEvents,
  getSessionNavigation,
  listParticipants,
  createExport,
  getExport,
  downloadExport,
  cancelOrganizerRegistration,
} from "../../../lib/generated/clients/index.ts";
import { parseParticipantsPage } from "../model/participants-page.ts";
import { browserConfig } from "../../../lib/transport.ts";
import type { ExportJob } from "../../../lib/generated/types/index.ts";
export type { OrganizerEvent, Participant, ExportJob } from "../../../lib/generated/types/index.ts";

export class OrganizerRequestError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("Не удалось выполнить запрос.");
    this.status = status;
  }
}

export function organizerApi(origin: string, signal: AbortSignal) {
  const config = () => browserConfig(origin, AbortSignal.any([signal, AbortSignal.timeout(10000)]));
  async function readJob(response: Awaited<ReturnType<typeof getExport>>): Promise<ExportJob> {
    if (!response.ok) throw new OrganizerRequestError(response.status);
    const result = await response.json();
    if (result.state === "denied") throw new OrganizerRequestError(403);
    return result;
  }
  return {
    async identity() {
      try {
        const response = await getSessionNavigation(config());
        const email = response.ok ? (await response.json()).identity?.email : null;
        return typeof email === "string" && email.trim() ? email : null;
      } catch {
        return null;
      }
    },
    async events(lang: "ru" | "en" = "ru") {
      const response = await listOrganizerEvents({
        ...config(),
        headers: { "Accept-Language": lang },
      });
      if (!response.ok) throw new OrganizerRequestError(response.status);
      return response.json();
    },
    async participants(id: string, offset: number, cancelled: boolean, q?: string) {
      const response = await listParticipants(
        encodeURIComponent(id),
        { offset, includeCancelled: cancelled ? "1" : undefined, q },
        config(),
      );
      if (!response.ok) throw new OrganizerRequestError(response.status);
      return parseParticipantsPage(await response.json());
    },
    async start(id: string, cancelled: boolean, q?: string): Promise<ExportJob> {
      return readJob(
        await createExport(
          encodeURIComponent(id),
          { includeCancelled: cancelled ? "1" : undefined, q },
          config(),
        ),
      );
    },
    async cancel(id: string, registration: string) {
      return cancelOrganizerRegistration(
        encodeURIComponent(id),
        encodeURIComponent(registration),
        config(),
      );
    },
    async status(id: string, jobId: string) {
      return readJob(await getExport(encodeURIComponent(id), encodeURIComponent(jobId), config()));
    },
    async file(id: string, jobId: string) {
      const response = await downloadExport(
        encodeURIComponent(id),
        encodeURIComponent(jobId),
        config(),
      );
      if (!response.ok) throw new OrganizerRequestError(response.status);
      return response.blob();
    },
  };
}
