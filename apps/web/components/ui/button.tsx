"use client";

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Spinner } from "./spinner";

const buttonVariants = cva(
  "inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-center text-base font-semibold leading-snug disabled:cursor-not-allowed disabled:opacity-60",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary px-5 text-primary-foreground hover:bg-primary-hover not-disabled:active:bg-[color-mix(in_srgb,var(--primary-hover)_85%,black)]",
        outline:
          "border-input bg-card text-foreground hover:bg-muted not-disabled:active:bg-primary not-disabled:active:text-primary-foreground",
        ghost:
          "border-transparent px-3 text-primary hover:bg-muted not-disabled:active:bg-primary not-disabled:active:text-primary-foreground",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground not-disabled:active:bg-[color-mix(in_srgb,var(--destructive)_85%,black)]",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Button({
  variant,
  unstyled,
  className,
  loadingLabel,
  children,
  ...props
}: Omit<ButtonPrimitive.Props, "className"> &
  VariantProps<typeof buttonVariants> & {
    loadingLabel?: string;
    unstyled?: boolean;
    className?: string;
  }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(
        !unstyled && buttonVariants({ variant }),
        loadingLabel && "relative",
        className,
      )}
      {...props}
    >
      {loadingLabel && typeof children !== "function" ? (
        <>
          <span className="opacity-0">{children}</span>
          <span className="absolute inset-0 grid place-items-center">
            <Spinner label={loadingLabel} />
          </span>
        </>
      ) : (
        children
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
