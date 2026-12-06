import { z } from "zod";
import { participantStatusEnum } from "../../../lib/generated/types/Participant.ts";

const page = z.object({
  participants: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        email: z.string().email(),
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
