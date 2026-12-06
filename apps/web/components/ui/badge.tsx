import type { ComponentPropsWithoutRef } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("w-fit rounded-lg px-2", {
  variants: {
    variant: {
      muted: "bg-muted",
      success: "bg-success text-success-foreground",
      destructive: "bg-muted text-destructive",
    },
  },
  defaultVariants: { variant: "muted" },
});

export function Badge({
  as: Tag = "span",
  variant,
  className,
  ...props
}: ComponentPropsWithoutRef<"span"> & VariantProps<typeof badgeVariants> & { as?: "span" | "p" }) {
  return <Tag data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}
