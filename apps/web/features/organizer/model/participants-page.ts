import { z } from "zod";
import { participantStatusEnum } from "../../../lib/generated/types/Participant.ts";
import type { ListParticipants200 } from "../../../lib/generated/types/ListParticipants.ts";

const page = z.object({
  participants: z.array(z.object({
    id: z.string().uuid(),
    name: z.string(),
    email: z.string().email(),
    status: z.nativeEnum(participantStatusEnum),
    date: z.string().nullable(),
  })).max(100),
  hasMore: z.boolean(),
});

export function parseParticipantsPage(value: unknown): ListParticipants200 {
  return page.parse(value);
}
