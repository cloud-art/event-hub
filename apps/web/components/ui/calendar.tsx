"use client";

import { DayPicker, type DayPickerProps } from "react-day-picker";
import { cn } from "@/lib/utils";

export function Calendar({ className, classNames, ...props }: DayPickerProps) {
  return (
    <DayPicker
      {...props}
      className={cn("relative w-full", className)}
      classNames={{
        month_caption: "flex min-h-10 items-center justify-center px-10 font-semibold",
        nav: "pointer-events-none absolute inset-x-0 top-0 flex justify-between",
        button_previous: "pointer-events-auto size-10 hover:bg-muted",
        button_next: "pointer-events-auto size-10 hover:bg-muted",
        chevron: "mx-auto size-5 fill-current",
        month_grid: "w-full table-fixed text-center",
        weekday: "text-sm font-normal text-muted-foreground",
        day_button: "min-h-10 w-full rounded-lg hover:bg-muted",
        selected: "[&_button]:bg-primary [&_button]:text-primary-foreground",
        range_middle: "[&_button]:rounded-none [&_button]:bg-muted [&_button]:text-foreground",
        ...classNames,
      }}
    />
  );
}
