import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Empty({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty"
      role="status"
      className={cn(
        "flex flex-col items-center justify-center text-center text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
