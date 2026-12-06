"use client";

import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";
import { useCallback, useState } from "react";

export function Checkbox({
  checked,
  defaultChecked,
  disabled,
  name,
  value,
  onCheckedChange,
}: {
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  name?: string;
  value?: string;
  onCheckedChange?: (checked: boolean) => void;
}) {
  const [initial, setInitial] = useState<boolean | null>(null);
  const mountNative = useCallback((input: HTMLInputElement | null) => {
    if (input) setInitial(input.checked);
  }, []);

  if (initial === null) {
    return (
      <input
        ref={mountNative}
        className="size-[18px] shrink-0 accent-primary"
        type="checkbox"
        name={name}
        value={value}
        checked={checked}
        defaultChecked={checked === undefined ? defaultChecked : undefined}
        disabled={disabled}
        onChange={(event) => onCheckedChange?.(event.currentTarget.checked)}
      />
    );
  }

  return (
    <BaseCheckbox.Root
      className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-sm border border-input bg-card focus-visible:outline-2 focus-visible:outline-ring data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-disabled:opacity-60"
      name={name}
      value={value}
      checked={checked}
      defaultChecked={initial}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
    >
      <BaseCheckbox.Indicator>
        <Check aria-hidden="true" size={14} />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}
