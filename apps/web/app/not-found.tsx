import Link from "next/link";

export default function NotFound() {
  return (
    <main>
      <h1>Мероприятие не найдено</h1>
      <Link href="/">Все мероприятия</Link>
    </main>
  );
}
