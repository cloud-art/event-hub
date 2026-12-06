"use client";

import { Collapsible as BaseCollapsible } from "@base-ui/react/collapsible";
import { useState, type ReactNode } from "react";

export function Collapsible({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<boolean | null>(null);
  const triggerClass =
    "grid min-h-11 cursor-pointer place-items-center rounded-lg border border-input bg-card px-2 text-center font-semibold";

  return (
    <BaseCollapsible.Root className="contents" open={open ?? false} onOpenChange={setOpen}>
      {open === null ? (
        <details
          className="peer hidden max-md:block"
          ref={(node) => {
            if (node) setOpen(node.open);
          }}
        >
          <summary className={triggerClass} aria-controls={id}>
            {label}
          </summary>
        </details>
      ) : (
        <BaseCollapsible.Trigger className={`${triggerClass} md:hidden`} aria-controls={id}>
          {label}
        </BaseCollapsible.Trigger>
      )}
      <BaseCollapsible.Panel
        id={id}
        keepMounted
        hidden={false}
        className="contents max-md:hidden max-md:data-open:contents max-md:peer-open:contents"
      >
        {children}
      </BaseCollapsible.Panel>
    </BaseCollapsible.Root>
  );
}
