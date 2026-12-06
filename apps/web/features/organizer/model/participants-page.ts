import { z } from "zod";
import { participantStatusEnum } from "../../../lib/generated/types/Participant.ts";

const page = z.object({
  participants: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        email: z.string(),
        status: z.nativeEnum(participantStatusEnum),
        date: z.string().nullable(),
      }),
    )
    .max(100),
  hasMore: z.boolean(),
  total: z.number().int().nonnegative().optional(),
  cancelledTotal: z.number().int().nonnegative().optional(),
});

export function parseParticipantsPage(value: unknown) {
  return page.parse(value);
}

export function consistentPages(pages: z.infer<typeof page>[]) {
  const seen = new Set<string>();
  let total: number | undefined;
  let cancelledTotal: number | undefined;
  let cancelled = 0;
  for (const [index, part] of pages.entries()) {
    if (part.hasMore && part.participants.length !== 100) return false;
    if (part.cancelledTotal !== undefined) {
      if (cancelledTotal !== undefined && part.cancelledTotal !== cancelledTotal) return false;
      cancelledTotal = part.cancelledTotal;
    }
    for (const row of part.participants) {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      if (row.status === "Отменена") cancelled++;
    }
    if (part.total !== undefined) {
      if (total !== undefined && total !== part.total) return false;
      total = part.total;
    }
    if (
      cancelledTotal !== undefined &&
      (cancelled > cancelledTotal ||
        (!part.hasMore && cancelled !== cancelledTotal) ||
        (total !== undefined && cancelledTotal - cancelled > total - seen.size))
    )
      return false;
    if (
      total !== undefined &&
      (seen.size !== Math.min((index + 1) * 100, total) || part.hasMore !== seen.size < total)
    )
      return false;
  }
  return true;
}
