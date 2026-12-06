import { PosterStrip } from "@/features/event-poster/ui/poster-strip";

export default function Posters() {
  const slides = ["Первая афиша", "Вторая афиша"].map((title, index) => (
    <a key={title} className="block min-h-48 w-full bg-muted" href={`?event=${index}`}>
      {title}
    </a>
  ));
  return (
    <main className="mx-auto max-w-3xl" data-eventhub-theme="">
      <PosterStrip slides={slides} label="Две афиши" />
      <PosterStrip slides={slides.slice(0, 1)} label="Одна афиша" />
    </main>
  );
}
