export type OrganizerEvent = { id: string; title: string };
export type Participant = { name: string; email: string; status: string; date: string };
export type ExportJob = { id: string; state: "queued" | "ready" | "denied" | "failed" };

export class OrganizerRequestError extends Error {
  readonly status: number;
  constructor(status: number) { super("Не удалось выполнить запрос."); this.status = status; }
}

export function organizerApi(origin: string, signal: AbortSignal) {
  async function request(path: string, method = "GET") {
    const response = await fetch(`${origin}/api/v1/organizer/events${path}`, {
      method, signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      cache: "no-store", credentials: "include", redirect: "error",
    });
    if (!response.ok) throw new OrganizerRequestError(response.status);
    return response;
  }
  const event = (id: string) => `/${encodeURIComponent(id)}`;
  const job = (id: string, jobId: string) => `${event(id)}/exports/${encodeURIComponent(jobId)}`;
  async function readJob(response: Response): Promise<ExportJob> {
    const result: ExportJob = await response.json();
    if (result.state === "denied") throw new OrganizerRequestError(403);
    return result;
  }
  return {
    async events(): Promise<{ events: OrganizerEvent[] }> { return (await request("")).json(); },
    async participants(id: string, offset: number, cancelled: boolean): Promise<{ participants: Participant[]; hasMore: boolean }> {
      const query = new URLSearchParams({ offset: String(offset) });
      if (cancelled) query.set("includeCancelled", "1");
      return (await request(`${event(id)}/participants?${query}`)).json();
    },
    async start(id: string, cancelled: boolean): Promise<ExportJob> {
      return readJob(await request(`${event(id)}/exports${cancelled ? "?includeCancelled=1" : ""}`, "POST"));
    },
    async status(id: string, jobId: string): Promise<ExportJob> { return readJob(await request(job(id, jobId))); },
    async file(id: string, jobId: string) { return (await request(`${job(id, jobId)}/file`)).blob(); },
  };
}
