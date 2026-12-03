# Next.js — WIP

Перед работой прочитать корневой `AGENTS.md` и документы затронутого требования.

- Обязательный стек: Next.js 16, TypeScript, Tailwind.
- Данные получать через API Symfony; не обращаться напрямую к БД или Битриксу.
- Не дублировать серверные правила записи, оплаты и доступа в интерфейсе.
- Публичные страницы проектировать с учётом поиска и превью ссылок в Telegram.
- Фильтры подборки должны восстанавливаться из ссылки.
- Предусматривать русский и английский, мобильные экраны, клавиатурную навигацию и читаемый контраст.
- Для сценария описывать загрузку, пустое состояние, ошибку и успех.
- Дату мероприятия показывать с понятным часовым поясом; не полагаться только на время браузера.
- Общие компоненты и дизайн-токены готовить к переиспользованию и будущей тёмной теме.
- Не считать число мест на открытой странице гарантией завершённого бронирования.

Код, библиотеки интерфейса и команды проверок пока отсутствуют.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
