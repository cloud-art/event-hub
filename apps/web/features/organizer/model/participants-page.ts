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
  for (const [index, part] of pages.entries()) {
    for (const row of part.participants) {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
    }
    if (part.total !== undefined) {
      if (total !== undefined && total !== part.total) return false;
      total = part.total;
    }
    if (
      total !== undefined &&
      (seen.size !== Math.min((index + 1) * 100, total) || part.hasMore !== seen.size < total)
    )
      return false;
  }
  return true;
}
