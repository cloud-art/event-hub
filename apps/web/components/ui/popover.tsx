"use client";

import { Popover as BasePopover } from "@base-ui/react/popover";
import { cn } from "@/lib/utils";

export const Popover = BasePopover.Root;
export const PopoverTrigger = BasePopover.Trigger;

export function PopoverContent({
  align,
  side,
  sideOffset = 4,
  container,
  className,
  ...props
}: Omit<BasePopover.Popup.Props, "className"> &
  Pick<BasePopover.Positioner.Props, "align" | "side" | "sideOffset"> &
  Pick<BasePopover.Portal.Props, "container"> & { className?: string }) {
  return (
    <BasePopover.Portal container={container}>
      <BasePopover.Positioner align={align} side={side} sideOffset={sideOffset} className="z-20">
        <BasePopover.Popup
          data-slot="popover-content"
          className={cn(
            "max-h-[var(--available-height)] max-w-[var(--available-width)] overflow-auto border border-border bg-popover p-4 text-popover-foreground shadow-lg",
            className,
          )}
          {...props}
        />
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}
