"use client";

import { Combobox } from "@/components/ui/combobox";

export function CatalogTheme({
  en,
  selected,
  items,
}: {
  en: boolean;
  selected: string;
  items: { value: string; label: string; russian: boolean }[];
}) {
  return (
    <Combobox
      name="theme"
      defaultValue={selected}
      label={en ? "Theme" : "Тема"}
      searchLabel={en ? "Search themes" : "Поиск тем"}
      emptyLabel={en ? "No themes found" : "Темы не найдены"}
      items={items.map(({ value, label, russian }) => ({
        value,
        label,
        lang: russian ? "ru" : undefined,
      }))}
    />
  );
}
