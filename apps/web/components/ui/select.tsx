"use client";

import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { cn } from "@/lib/utils";
import { NativeSelect } from "./native-select";

export function Select({
  label,
  items,
  value,
  defaultValue = "",
  onValueChange,
  disabled,
  className,
  name,
}: {
  label: string;
  items: { value: string; label: string; lang?: string }[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  className?: string;
  name?: string;
}) {
  const id = useId();
  const [field, setField] = useState<{ draft: string; container?: HTMLElement } | null>(null);
  const mountNative = useCallback((node: HTMLSelectElement | null) => {
    if (!node) return;
    // Забираем фактический выбор браузера, в том числе сделанный до гидратации.
    const theme = node.closest<HTMLElement>("[data-eventhub-theme]");
    setField({
      draft: node.value,
      container: theme && !theme.contains(node.ownerDocument.body) ? theme : undefined,
    });
  }, []);
  const selected = value ?? field?.draft ?? defaultValue;
  function change(next: string) {
    setField((current) => current && { ...current, draft: next });
    onValueChange?.(next);
  }
  return (
    <>
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      {!field ? (
        <NativeSelect
          ref={mountNative}
          id={id}
          name={name}
          disabled={disabled}
          className={className}
          defaultValue={value === undefined ? defaultValue : undefined}
          value={value}
          onChange={(event) => change(event.target.value)}
        >
          {items.map((item) => (
            <option key={item.value} value={item.value} lang={item.lang}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <BaseSelect.Root
          items={items}
          name={name}
          value={selected}
          disabled={disabled}
          onValueChange={(next) => {
            if (next !== null) change(next);
          }}
        >
          <BaseSelect.Trigger
            id={id}
            aria-labelledby={`${id}-label`}
            data-slot="select-trigger"
            className={cn(
              "relative flex min-h-11 w-full min-w-0 items-center rounded-lg border border-input bg-card py-2 ps-3 pe-9 text-start text-foreground disabled:opacity-60",
              className,
            )}
          >
            <BaseSelect.Value
              className="truncate"
              lang={items.find((item) => item.value === selected)?.lang}
            />
            <BaseSelect.Icon className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground">
              <ChevronDown size={16} />
            </BaseSelect.Icon>
          </BaseSelect.Trigger>
          <BaseSelect.Portal container={field.container}>
            <BaseSelect.Positioner
              alignItemWithTrigger={false}
              sideOffset={4}
              className="z-[60] w-[var(--anchor-width)] max-w-[var(--available-width)]"
            >
              <BaseSelect.Popup
                data-slot="select-content"
                className="max-h-[var(--available-height)] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
              >
                <BaseSelect.List>
                  {items.map((item) => (
                    <BaseSelect.Item
                      key={item.value}
                      value={item.value}
                      lang={item.lang}
                      className="relative cursor-default rounded-sm py-2 ps-2 pe-8 break-words outline-none data-highlighted:bg-muted data-highlighted:text-primary"
                    >
                      <BaseSelect.ItemText>{item.label}</BaseSelect.ItemText>
                      <BaseSelect.ItemIndicator className="absolute end-2 top-1/2 -translate-y-1/2">
                        <Check size={16} />
                      </BaseSelect.ItemIndicator>
                    </BaseSelect.Item>
                  ))}
                </BaseSelect.List>
              </BaseSelect.Popup>
            </BaseSelect.Positioner>
          </BaseSelect.Portal>
        </BaseSelect.Root>
      )}
    </>
  );
}
