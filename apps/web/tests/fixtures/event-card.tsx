import { EventCard } from "@/features/event-poster";
import type { EventItem } from "@/app/events";

// Используется вместо главной страницы только в одноразовом тестовом контейнере.
const event: EventItem = {
  id: "city-archive",
  title: "Архив",
  format: "online",
  startsAt: "2027-03-27T16:00:00+05:00",
  timezone: "Asia/Yekaterinburg",
  theme: "История",
  city: "Город",
  venue: "Площадка",
  fallbackFields: ["title", "theme", "city", "venue"],
  program: [],
  speakers: [],
  description: "",
};

export default function Fixture() {
  return (
    <main>
      <EventCard event={event} lang="en" href="/events/city-archive?lang=en" />
    </main>
  );
}
