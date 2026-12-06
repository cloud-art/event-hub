"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export default function Page() {
  const [values, setValues] = useState<string[]>([]);
  return (
    <main>
      <h1>Заявка</h1>
      <ul>
        <li>Контактные данные</li>
      </ul>
      <form
        data-eventhub-theme=""
        onSubmit={(event) => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get("name");
          if (typeof name !== "string") return;
          setValues((previous) => [...previous, name]);
        }}
      >
        <label>
          Имя
          <Input name="name" />
        </label>
        <Button type="submit">Добавить</Button>
        <Button type="submit" disabled>
          Недоступно
        </Button>
        <output>{JSON.stringify(values)}</output>
        <Select
          name="mode"
          label="Формат"
          items={[
            { value: "hall", label: "Зал" },
            { value: "online", label: "Онлайн" },
          ]}
          defaultValue="hall"
        />
        <Combobox
          name="city"
          label="Город"
          searchLabel="Поиск города"
          emptyLabel="Нет городов"
          items={[
            { value: "minsk", label: "Минск" },
            { value: "moscow", label: "Москва" },
          ]}
        />
      </form>
    </main>
  );
}
