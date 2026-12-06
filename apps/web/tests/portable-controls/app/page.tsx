"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
      </form>
    </main>
  );
}
