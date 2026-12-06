import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EventCard } from "@/features/event-poster";
import "./palette.css";

const event = {
  id: "city-archive",
  title: "Городской архив",
  startsAt: "2027-03-27T16:00:00+05:00",
  timezone: "Asia/Yekaterinburg",
  city: "Екатеринбург",
  venue: "Читальный зал",
  description: "",
  speakers: [],
  program: [],
};

export default function ThemeSample() {
  return (
    <main className="theme-sample" data-eventhub-theme="">
      <label>
        Имя
        <Input defaultValue="Анна" />
      </label>
      <Button>Добавить</Button>
      <EventCard event={{ ...event, theme: "История" }} lang="ru" href="/events/city-archive" />
      <EventCard event={event} lang="ru" href="/events/city-archive" alternate />
      <Button variant="outline">С рамкой</Button>
      <Button variant="ghost">Без рамки</Button>
    </main>
  );
}
