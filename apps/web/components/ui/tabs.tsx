"use client";

import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

function TabsList({
  className,
  ...props
}: Omit<BaseTabs.List.Props, "className"> & { className?: string }) {
  return (
    <BaseTabs.List
      data-slot="tabs-list"
      activateOnFocus
      className={cn("flex gap-1.5 border-b border-border max-[680px]:py-1", className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: Omit<BaseTabs.Tab.Props, "className"> & { className?: string }) {
  return (
    <BaseTabs.Tab
      className={cn(
        "inline-flex min-h-11 items-center border-b-2 border-transparent px-3.5 py-2.5 font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-selected:border-primary aria-selected:text-primary",
        className,
      )}
      {...props}
    />
  );
}

export const Tabs = {
  Root: BaseTabs.Root,
  List: TabsList,
  Tab: TabsTrigger,
  Panel: BaseTabs.Panel,
};
