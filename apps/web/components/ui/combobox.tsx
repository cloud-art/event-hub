"use client";

import { Combobox as BaseCombobox } from "@base-ui/react/combobox";
import { ChevronDown } from "lucide-react";
import { useCallback, useState } from "react";
import { NativeSelect } from "./native-select";

type Item = { value: string; label: string; lang?: string };

export function Combobox({
  name,
  label,
  searchLabel,
  emptyLabel,
  defaultValue,
  disabled,
  items,
}: {
  name: string;
  label: string;
  searchLabel: string;
  emptyLabel: string;
  defaultValue?: string;
  disabled?: boolean;
  items: Item[];
}) {
  const [field, setField] = useState<{ initial: string; container?: HTMLElement } | null>(null);
  const mountNative = useCallback((node: HTMLSelectElement | null) => {
    if (!node) return;
    const theme = node.closest<HTMLElement>("[data-eventhub-theme]");
    setField({
      initial: node.value,
      container: theme && !theme.contains(node.ownerDocument.body) ? theme : undefined,
    });
  }, []);
  if (!field)
    return (
      <label className="grid min-w-0 gap-1">
        {label}
        <NativeSelect ref={mountNative} name={name} defaultValue={defaultValue} disabled={disabled}>
          {items.map((item) => (
            <option key={item.value} value={item.value} lang={item.lang}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
      </label>
    );
  return (
    <div className="grid min-w-0 gap-1">
      <BaseCombobox.Root
        items={items}
        name={name}
        disabled={disabled}
        defaultValue={items.find((item) => item.value === field.initial)}
        itemToStringValue={(item) => item.value}
        isItemEqualToValue={(item, selected) => item.value === selected.value}
        itemToStringLabel={(item) => item.label}
      >
        <BaseCombobox.Label>{label}</BaseCombobox.Label>
        <BaseCombobox.Trigger className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-start disabled:opacity-60">
          <span className="truncate">
            <BaseCombobox.Value />
          </span>
          <ChevronDown size={16} aria-hidden="true" className="shrink-0" />
        </BaseCombobox.Trigger>
        <BaseCombobox.Portal container={field.container}>
          <BaseCombobox.Positioner sideOffset={4} className="z-20 w-[var(--anchor-width)]">
            <BaseCombobox.Popup
              data-slot="combobox-content"
              className="rounded-lg border border-border bg-card p-1 shadow-lg"
            >
              <BaseCombobox.Input
                aria-label={searchLabel}
                placeholder={searchLabel}
                className="min-h-11 w-full rounded border border-input px-2"
              />
              <BaseCombobox.Empty className="px-2 text-sm">{emptyLabel}</BaseCombobox.Empty>
              <BaseCombobox.List className="max-h-56 overflow-y-auto">
                {(item: Item) => (
                  <BaseCombobox.Item
                    key={item.value}
                    value={item}
                    lang={item.lang}
                    className="cursor-pointer rounded px-2 py-2 data-highlighted:bg-muted data-selected:font-semibold"
                  >
                    {item.label}
                  </BaseCombobox.Item>
                )}
              </BaseCombobox.List>
            </BaseCombobox.Popup>
          </BaseCombobox.Positioner>
        </BaseCombobox.Portal>
      </BaseCombobox.Root>
    </div>
  );
}
