import type { createPaidCheckout } from "../lib/generated/clients/createPaidCheckout.ts";

type HeadersOption = NonNullable<Parameters<typeof createPaidCheckout>[3]>["headers"];

({ "X-Request-ID": "test" }) satisfies HeadersOption;
// @ts-expect-error Генератор объединяет словари, а не экземпляры Headers.
new Headers() satisfies HeadersOption;
// @ts-expect-error Список пар нельзя объединять как словарь.
[["X-Request-ID", "test"]] satisfies HeadersOption;
