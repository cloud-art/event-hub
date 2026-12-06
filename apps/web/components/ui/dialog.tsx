"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { cn } from "@/lib/utils";

function DialogContent({
  className,
  ...props
}: Omit<Dialog.Popup.Props, "className"> & { className?: string }) {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop data-slot="dialog-overlay" className="fixed inset-0 z-50 bg-black/40" />
      <Dialog.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 max-h-[88dvh] w-[min(35rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-auto overscroll-contain rounded-lg border border-border bg-card p-7 text-foreground max-[680px]:inset-x-0 max-[680px]:top-auto max-[680px]:bottom-0 max-[680px]:w-full max-[680px]:translate-none max-[680px]:rounded-b-none max-[680px]:px-5 max-[680px]:pt-6 max-[680px]:pb-[max(1.25rem,env(safe-area-inset-bottom))]",
          className,
        )}
        {...props}
      />
    </Dialog.Portal>
  );
}

export { Dialog, AlertDialog, DialogContent };
