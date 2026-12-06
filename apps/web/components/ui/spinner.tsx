import { LoaderCircle } from "lucide-react";

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status" aria-label={label} className="grid w-full place-items-center">
      <LoaderCircle aria-hidden="true" className="size-5 shrink-0 motion-safe:animate-spin" />
    </span>
  );
}
