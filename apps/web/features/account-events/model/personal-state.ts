import { z } from "zod";

// Дополнительное чтение из complete-theme-b-account-api. Старый ответ не даёт новых действий.
const hold = z.object({
  id: z.string().uuid(),
  status: z.enum(["awaiting_payment", "checking", "expired"]),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  amount: z
    .string()
    .regex(/^\d{1,9}\.\d{2}$/)
    .optional(),
  members: z.array(z.object({ name: z.string(), email: z.string().email() })).optional(),
  canWithdraw: z.boolean().default(false),
  paymentUrl: z
    .string()
    .url()
    .refine((value) => {
      const url = URL.canParse(value) && new URL(value);
      return !!url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    })
    .optional(),
});
const history = z.object({
  id: z.string(),
  email: z.string().email(),
  status: z.literal("canceled"),
});

export function personalState(value: unknown) {
  const parsed = z
    .object({
      holds: z.array(hold).optional(),
      history: z.array(history).optional(),
      cancellableOwnSeatId: z.string().uuid().optional().catch(undefined),
    })
    .safeParse(value);
  return parsed.success ? parsed.data : {};
}
