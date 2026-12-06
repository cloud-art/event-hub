"use client";

import { Field as FieldPrimitive } from "@base-ui/react/field";
import { cn } from "@/lib/utils";

export function Field({
  className,
  ...props
}: Omit<FieldPrimitive.Root.Props, "className"> & { className?: string }) {
  return (
    <FieldPrimitive.Root
      data-slot="field"
      className={cn("grid min-w-0 gap-1", className)}
      {...props}
    />
  );
}

export const FieldLabel = FieldPrimitive.Label;
