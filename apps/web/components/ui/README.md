# Компоненты форм вне EventHub

Проверено для React 19, Base UI и Tailwind CSS 4 с `@tailwindcss/postcss`.
Компоненты используют `@base-ui/react`, `class-variance-authority` и общий
`cn` (`clsx`, `tailwind-merge`). Версии зафиксированы в `apps/web/package-lock.json`.

1. Сделайте доступными используемые файлы `components/ui`, включая их локальные
   зависимости (`Button` использует `Spinner`), `theme.css` и `lib/utils.ts`.
   Настройте `@/lib/utils` на этот `utils.ts`.
   В проверочном интерфейсе `@/` указывает на корень с `components/` и `lib/`.
2. Подключите CSS через PostCSS. Готовая [точка входа](../../tests/portable-controls/app/controls.css)
   импортирует тему и утилиты Tailwind без глобального сброса `preflight`,
   затем `theme.css`. Директива `@source "../components/ui"` указывает на каталог
   исходных компонентов относительно этой точки входа. Если у потребителя Tailwind уже
   подключён, достаточно импорта темы и обнаружения классов используемых компонентов.
3. Импортируйте `Button` из `@/components/ui/button` и `Input` из
   `@/components/ui/input`. Задайте их общему родителю `data-eventhub-theme=""`,
   подпишите поле через `label`. Переменные цвета наследуются внутри этой
   области. Если всплывающие панели выводятся в `body`, область темы должна
   включать и контейнер портала. [Пример формы](../../tests/portable-controls/app/page.tsx) не
   использует страницы, шапку или `app/globals.css` EventHub.

Для подписанного текстового поля используйте `Field` с `FieldLabel` и `Input`.
`Select`, `Combobox` и `Checkbox` выводят нативные контролы в исходном HTML;
не добавляйте отдельный скрытый `input` с тем же именем. `Calendar` требует
`react-day-picker`, а `Carousel` — `embla-carousel-react` и `embla-carousel-autoplay`;
импортируйте их из соответствующих модулей только там, где они нужны.

## Проверка

Из корня репозитория, с тестовым каталогом, где `api:8080` отдаёт `city-archive`:

```bash
export CATALOG_NETWORK=eventhub-ui-review_default
export COMPOSE_FILE=apps/web/tests/portable-controls/compose.yaml
export COMPOSE_PROJECT_NAME=eh-controls
docker compose build consumer site browser
docker compose up -d consumer site
docker compose run --rm browser consumer
docker compose run --rm browser site
docker compose down
```

Проект не публикует порты. Только `site` подключается к указанной сети для
чтения каталога. Проверка страницы входа не отправляет пароль.
