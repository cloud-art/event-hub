"use client";

import { Combobox } from "@base-ui/react/combobox";
import { ChevronDown } from "lucide-react";
import { useSyncExternalStore } from "react";
import { NativeSelect } from "@/components/ui/native-select";

const subscribe = () => () => {};
type Theme = { value: string; label: string; russian: boolean };

export function CatalogTheme({
  en,
  selected,
  items,
}: {
  en: boolean;
  selected: string;
  items: Theme[];
}) {
  const interactive = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const label = en ? "Theme" : "Тема";
  if (!interactive)
    return (
      <label className="grid min-w-0 gap-1">
        {label}
        <NativeSelect name="theme" defaultValue={selected}>
          {items.map((item) => (
            <option key={item.value} value={item.value} lang={item.russian ? "ru" : undefined}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
      </label>
    );
  return (
    <div className="grid min-w-0 gap-1">
      <Combobox.Root
        items={items}
        name="theme"
        defaultValue={items.find((item) => item.value === selected)}
        itemToStringValue={(item) => item.value}
        itemToStringLabel={(item) => item.label}
      >
        <Combobox.Label>{label}</Combobox.Label>
        <Combobox.Trigger className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-start">
          <span className="truncate">
            <Combobox.Value />
          </span>
          <ChevronDown size={16} aria-hidden="true" className="shrink-0" />
        </Combobox.Trigger>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} className="z-20 w-[var(--anchor-width)]">
            <Combobox.Popup className="rounded-lg border border-border bg-card p-1 shadow-lg">
              <Combobox.Input
                aria-label={en ? "Search themes" : "Поиск тем"}
                placeholder={en ? "Search themes" : "Поиск тем"}
                className="min-h-11 w-full rounded border border-input px-2"
              />
              <Combobox.Empty className="px-2 text-sm">
                {en ? "No themes found" : "Темы не найдены"}
              </Combobox.Empty>
              <Combobox.List className="max-h-56 overflow-y-auto">
                {(item: Theme) => (
                  <Combobox.Item
                    key={item.value}
                    value={item}
                    lang={item.russian ? "ru" : undefined}
                    className="cursor-pointer rounded px-2 py-2 data-highlighted:bg-muted data-selected:font-semibold"
                  >
                    {item.label}
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </div>
  );
}
