import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type AlertProps = ComponentProps<"div"> & {
  as?: "div" | "p";
  variant?: "default" | "destructive";
};

export function Alert({ as: Tag = "div", variant = "default", className, ...props }: AlertProps) {
  return (
    <Tag
      role="alert"
      data-slot="alert"
      data-variant={variant}
      className={cn(variant === "destructive" && "text-destructive", className)}
      {...props}
    />
  );
}
