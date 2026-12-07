# Design

## Context

- Сайт смешивает два роутера. App Router (`app/`) обслуживает каталог, Pages Router (`pages/`) — карточку мероприятия, кабинет, вход, регистрацию и служебный кабинет. Кабинет — `pages/me/events/[[...path]].tsx`: `getServerSideProps` ставит `Cache-Control: private, no-store`, проверяет `path` (иначе 404) и передаёт `headerSession`, `id`, `origin`, `lang`, `resolvedUrl`. Компонент монтируется с `key={id}`. Данные кабинета на сервере не читаются: SSR отдаёт заголовок и скелетон, чтение идёт в браузере.
- Форма записи монтируется в карточке `pages/events/[id].tsx`. Она получает `initial` из `registrationSession` (`lib/server-session.ts` → `readRegistration`), поэтому гость и вошедший пользователь до JavaScript видят разные состояния. Без `initial` форма читает доступ в браузере.
- Данные идут только через Symfony API: сгенерированные Kubb-клиенты `@/lib/generated/clients` (fetch, `dataReturnType: "full"`) и `browserConfig` из `@/lib/transport`. Операция `withdrawUnpaidHold` исключена из кодогенерации, поэтому отказ от брони вызывается ручным `fetch`.
- TanStack Query уже применяется в `catalog-filters/ui/catalog-selection.tsx` и `organizer/ui/participants.tsx`. Кабинет и запись его не используют.
- Образцы структуры в проекте: `features/organizer` (`api/`, `model/routing/`, `index.ts`, `server.ts`) и `features/event-poster/index.ts`.
- Тесты: браузерные сценарии `apps/web/tests/*.cjs` на Chromium и `playwright-core`. В `make test` (метка `web`) входят `catalog-selection.cjs`, `account-cancellation.cjs`, `account-entry.cjs` и `account-return-path.mjs`; `account-events.cjs` помечен `external` (`infra/test/account-browser.sh`). Остальные (`registration.cjs`, `paid-checkout.cjs`, `group-composition.cjs`, `account-tabs.cjs`, `account-payments.cjs`, `theme-b-personal.cjs`, `theme-b-baselines.cjs`) запускаются вручную против `next start` с синтетическими ответами API (`page.route`). `group-limit.cjs` требует стенд `web.eventhub.test`. Чистые функции проверяются `node --test` (`personal-state.mjs`); в манифест это пока не включено.

## Goals / Non-Goals

**Goals:**

- Ни один файл обеих фич не длиннее ~250 строк. Контейнеры не содержат разметки, view не вызывают API, роутер, `location`/`history`.
- Правила (доступность отмены и отказа, условие опроса, восстановление действия из якоря, разбор ответов команд) — чистые функции с тестами.
- Внешний код обращается к фичам только через точки входа; граница проверяется линтером.
- Побайтно тот же журнал запросов к API, те же aria-снимки и пиксельно те же скриншоты, что до переноса.

**Non-Goals:**

- Изменение поведения, текстов, маршрутов, якорей, запросов, таймаутов, SSR и доступности.
- Один роутер для всего сайта.
- TanStack Query в кабинете и записи.
- Рефакторинг карточки мероприятия, афиш каталога и остальных фич.
- Общий механизм i18n; изменение Kubb и зависимостей.

## Decisions

### D1. Целевое дерево

`account-events` содержит два сценария (список и участие в мероприятии), поэтому `ui/` делится на `list/`, `detail/` и `common/`. У `registration` один сценарий, поэтому `ui/` плоский, как в `organizer`. Глубина не больше `features/<name>/<слой>/<область>/<файл>`. Barrel-файлов внутри нет, импорты внутри фичи относительные.

```text
features/account-events/
  index.ts                          AccountEventsPage, PaymentLink (нужен registration)
  server.ts                         accountEventsServerSideProps
  api/
    read-account-view.ts            listAccountEvents/getAccountEvent + 401/403/404/ошибка → AccountView
    withdraw-hold.ts                ручной DELETE …/holds/{id}?acceptedPaidOutcome= (нет в Kubb)
    cancellation-reply.ts           разбор ответа отмены/отказа → login | consent(outcome) | notice(key) | failed
    payment-destination.ts          чтение группы, повторный createPaidCheckout с ключом startPayment → адрес перехода
  model/
    personal/personal-state.ts      перенос без изменений (zod-схема броней и истории)
    view/account-view.ts            тип AccountView, detailOf/listOf, needsRefresh (условие опроса 5 с)
    action/account-action.ts        target, selectedHold, selectedRow, canConfirm, PaidOutcome и его guard
    routing/account-location.ts     пути кабинета и карточки, адрес входа с returnTo, разбор/запись якорей #cancel=/#withdraw=, restorableAction
    routing/account-events-props.ts getServerSideProps из страницы, без изменений
  ui/
    account-events-page.tsx         <AccountEvents key={id} …/> — компонент страницы
    account-events.tsx              контейнер: хуки → выбор view, диалог ошибки выхода, кнопка «Выйти»
    account-events-view.tsx         <main>, <Head>, заголовок, ссылка «Мои мероприятия», статусы
    account-events-skeleton.tsx     навигация вкладок до загрузки + скелетон (повторяет разметку)
    use-account-view.ts             чтение, опрос, abort, pagehide/pageshow/visibilitychange, attempt
    use-account-action.ts           выбор действия, согласие, sending, notice, cancel()
    use-logout.ts                   logoutBrowser, leaving, logoutError
    list/events-list-view.tsx       вкладки «Актуальные/История» или один список, пустое состояние
    list/event-row-view.tsx         строка мероприятия
    list/use-history-tab.ts         синхронизация вкладки с #history
    detail/event-detail-view.tsx    сетка, сведения, трансляция, записи, история, программа, спикеры
    detail/hold-section-view.tsx    секция брони: заголовок, состав, сумма, срок, оплата, отказ
    detail/cancel-dialog-view.tsx   диалог подтверждения отмены/отказа
    common/account-copy.ts          paymentLabels, seatLabels, paidConsequences — дословно
    common/payment-states-view.tsx  PaymentStates
    common/event-times.tsx          Times (время события и «Ваше время»)
    common/payment-link.tsx         ссылка оплаты; логика перехода — api/payment-destination

features/registration/
  index.ts                          Registration
  server.ts                         readRegistration, guestRegistration, тип RegistrationState
  api/
    read-registration.ts            перенос model/access.ts без изменений
    submit-registration.ts          createPaidCheckout/createFreeRegistration с заголовками и таймаутом 10 с
    registration-reply.ts           разбор ответа → canceled | account | payment(groupId) | confirmed | guest | rejected(error, resetCommand) | lost
  model/
    draft/participant-rows.ts       Row, emptyRow, своё место (-1), предел 10, переключение флажка «Я участвую»
    draft/participants-check.ts     проверка имени и повтора адреса → индекс, поле, ключ сообщения; тело participants
    draft/registration-command.ts   переиспользование ключа идемпотентности после потери ответа
    draft/use-participant-rows.ts   состояние строк и черновик своего места (без API)
    price/registration-total.ts     итог и цена за место (те же toLocaleString)
  ui/
    registration.tsx                контейнер: доступ (initial/attempt), submit, выбор состояния
    registration-status-view.tsx    закрыто, нет доступа, ошибка с повтором, гость, отменено
    registration-result-view.tsx    подтверждено или бронь со ссылкой оплаты, фокус результата
    registration-dialog-view.tsx    диалог, заголовок, цена, форма, итог, ошибка
    participant-fieldset-view.tsx   блок одного участника
    registration-copy.ts            без изменений

features/login/index.ts             cardReturnPath (новая точка входа, только эта функция)
pages/me/events/[[...path]].tsx     export { AccountEventsPage as default } / accountEventsServerSideProps
```

Новые тесты `node --test` в `apps/web/tests/`: `account-location.mjs` (якоря, `restorableAction`, адрес входа), `account-view.mjs` (`needsRefresh`, селекторы действия), `account-cancellation-reply.mjs`, `registration-reply.mjs`, `registration-draft.mjs` (строки, проверка, ключ команды).

### D2. Где живёт server state

Server state остаётся на сгенерированных Kubb-клиентах (`fetch`), как сейчас.

- **Вызов и разбор ответа** — в `api/`. По skill слой `model` не импортирует `api` фичи, а разбор статусов и тел — обязанность `api`. Ручной `fetch` (`withdraw-hold.ts`) допускается только там, потому что операции нет в кодогенерации.
- **Хуки жизненного цикла** (`use-account-view`, `use-account-action`, `use-logout`) лежат в `ui/` рядом с контейнером: они вызывают `api/` и потому не могут быть в `model`. Они не возвращают JSX, только состояние и обработчики. View получают всё через пропсы.
- **Тип отображения и решения по нему** (`AccountView`, `needsRefresh`, `canConfirm`) — в `model/` без React. Хуки и view зависят от них.
- **`readRegistration`** используется на сервере (`lib/server-session.ts`) и в браузере. Он переезжает в `api/read-registration.ts`. Сервер получает его через `registration/server.ts`, контейнер — относительным импортом.

Порядок эффектов, массивы зависимостей, `AbortController`, `AbortSignal.timeout(10000|8000)`, `history.replaceState` и момент `setView("loading")` переносятся без изменений. Отдельно сохраняется сброс чтения после отмены: комментарий «Фоновый ответ, запрошенный до отмены…» и `setAttempt`. Поэтому `use-account-action` получает от `use-account-view` функцию `reload()`, которая делает ровно `activeRead.abort(); setView("loading"); setAttempt(+1)`.

### D3. Границы клиентских компонентов

- Обе фичи остаются клиентскими компонентами Pages Router. Директива `"use client"` им не нужна и не добавляется, иначе смешаются соглашения App Router.
- Доступ к `window`, `location`, `history`, `document` остаётся только внутри эффектов и обработчиков событий: хуков `ui/` и функций `model/routing/account-location.ts`, вызываемых из обработчиков. Ни один view и ни одна функция, выполняемая при рендере, не читает эти объекты.
- Начальное состояние кабинета — `"loading"`, вкладка истории — `false` до эффекта, как сейчас. Поэтому SSR-разметка и первая клиентская отрисовка совпадают.
- `Times` читает часовой пояс браузера при рендере. Это безопасно только потому, что `Times` рисуется после загрузки данных в браузере. Перенос сохраняет это условие: время не рендерится в скелетоне и в SSR.
- `registration.tsx` берёт начальное состояние из `initial` при первом рендере, а эффект пропускает чтение, пока `initial && !attempt`. Это переносится без изменений.

### D4. Тексты и разметка переносятся дословно

Строки RU/EN, классы Tailwind, атрибуты `aria-*`, `role`, `tabIndex`, `key` и порядок узлов копируются без переписывания. Словари `paymentLabels`, `seatLabels`, `paidConsequences` переезжают в `ui/common/account-copy.ts` целиком. Встроенные тернарные выражения остаются во view. Сведение их в словарь — отдельная правка с риском опечаток, она не входит. Так diff проверяется приёмом skill: изменения вне импортов — парные переносы строк.

### D5. Граница фичи в линтере

В `apps/web/.oxlintrc.json` добавляется `no-restricted-imports` с шаблонами для `account-events` и `registration` (внутренние `api|model|ui` запрещены вне фичи, точки входа разрешены). Шаблоны задаются по имени фичи, а не `features/*`, потому что остальные фичи ещё не переведены. Шаблоны должны ловить и `@/features/...`, и относительные `../../features/...`. Каталог `tests/` исключается: `node --test` проверяет внутренние чистые функции. Поддержку шаблонов oxlint 1.95 проверяет отрицательный контроль: намеренное нарушение даёт ошибку. Если контроль не срабатывает, граница проверяется командами инвариантов skill (раздел 3), и это записывается в tasks.

### D6. Эталон до и после

В `baseline/` change кладётся сценарий `capture.cjs`. Он не заменяет существующие тесты, а только фиксирует наблюдаемое. Сценарий запускается против `next start` с синтетическим API через `page.route`, по образцу `theme-b-personal.cjs` и `paid-checkout.cjs`. Для каждого состояния, на 390×844 и 1280×900, RU и EN, записываются:

- скриншот всей страницы;
- `ariaSnapshot()` для `main` и открытого диалога;
- журнал запросов к API: метод, путь с запросом, заголовки без меняющихся значений, тело. Случайный `Idempotency-Key` заменяется меткой, но отмечается совпадение ключей при повторе;
- исходный HTML ответа сервера для кабинета и карточки — сравнение SSR.

Состояния кабинета: загрузка, гость → редирект на вход, ошибка с повтором, нет доступа, нет мероприятия, пустые «Актуальные» и «История», список с оплатами, возвратом и приглашением. Затем участие с одной и несколькими бронями, с истёкшей бронью и с записями, диалоги отмены и отказа, согласие на последствие (409), восстановление действия из `#cancel=` после входа, ошибка выхода.

Состояния записи: закрыто и ещё не открыто, нет доступа, ошибка доступа, гость, форма бесплатная, платная и гибридная, свой и коллеги, предел 10, ошибка проверки, потеря ответа и повтор с тем же ключом, отказ 409, бронь со ссылкой оплаты, подтверждение, отменённая бронь, переход в кабинет при `checking`.

«До» снимается со сборки базового коммита во временном `git worktree`, «после» — со сборки рабочего дерева, в одном окружении и одним браузером. Критерий: 0 отличающихся пикселей, совпадение aria-снимков, журналов запросов и SSR-HTML. Тексты результатов (aria, журналы, HTML) сохраняются в `baseline/before/` и `baseline/after/`, PNG — во временном каталоге. «До» воспроизводится из базового коммита.

### D7. Отказ от перехода на один роутер

Переход кабинета, входа и карточки на App Router (или каталога на Pages Router) в объём не входит. Причины:

- меняется механизм SSR и заголовков: `getServerSideProps` с `Cache-Control: private, no-store` и `notFound` превращается в серверные компоненты и `metadata` вместо `next/head`;
- меняется передача `headerSession` через `_app`, разметка до гидратации и сама граница клиентских компонентов;
- shallow-переходы фильтров каталога (`nuqs`) завязаны на App Router.

Это изменение поведения и HTML, а не перенос файлов. Оно потребует отдельного change с delta specs и сравнением SSR всех страниц, и цель DEL-004 с ним не связана. Структура фич после этого change от роутера не зависит: страница остаётся однострочным реэкспортом, поэтому будущий переход затронет только `pages/` и `server.ts`.

## Alternatives

- **A1. Оставить файлы как есть, вынести только словари текстов.** Отклонено: основной объём — эффекты, разбор ответов и разметка. Правило отмены по-прежнему пришлось бы искать в JSX.
- **A2. Перевести чтение кабинета на TanStack Query (`useQuery` с `refetchInterval`).** Это соответствует решению Кирилла от 4 декабря 2026 года о стеке и правилу 10 skill. Отклонено в этом change, потому что меняет запросы:
  - повторы по умолчанию (3 попытки);
  - `refetchOnWindowFocus` и `refetchOnReconnect`;
  - дедупликацию и кеш между `key={id}`;
  - момент показа «loading» при фоновом опросе.

  Кабинет же явно отменяет чтение на `pagehide` и сбрасывает действие на `visibilitychange`. Чтобы повторить это поведение, пришлось бы отключить почти все возможности библиотеки. Возможный отдельный change — см. Open Questions.
- **A3. Хуки чтения в `model/` с внедрённой функцией запроса.** Это формально соблюдает «model не импортирует api», но добавляет параметр-функцию, которой нет другого применения. Отклонено ради простоты: хуки лежат рядом с контейнером (D2).
- **A4. Включить карточку `pages/events/[id].tsx` и `event-posters.tsx`.** Отклонено: это другая область (публичный каталог, SEO, превью Telegram, обратный отсчёт мест), для неё нужна новая фича карточки. Риск для SSR публичных страниц выше, а связь с кабинетом слабая.
- **A5. Вынести `PaymentLink` в отдельную фичу `payment`.** Отклонено: компонент читает кабинет (`getAccountEvent`, `personalState`) и принадлежит ему. `registration` получает его через `account-events/index.ts`.

## Порядок переноса

Каждый шаг — отдельная проверяемая точка, после которой сайт собран и поведение прежнее. Если время до заморозки заканчивается, change останавливается после последнего завершённого шага. Незавершённый шаг откатывается.

1. **Эталон «до»** (D6).
2. **Точки входа и тонкая страница:** `index.ts`, `server.ts`, `login/index.ts`, `pages/me/events` → реэкспорт, `lib/server-session.ts` → `registration/server`, `registration` → `PaymentLink` через `account-events/index.ts`, правило линтера. Логика не переносится.
3. **Model кабинета:** `personal-state` в `model/personal/`, `account-view`, `account-action`, `account-location` и тесты к ним. Компонент вызывает новые функции вместо встроенных выражений.
4. **API кабинета:** `read-account-view`, `withdraw-hold`, `cancellation-reply`, `payment-destination` и тест разбора.
5. **Хуки кабинета:** `use-account-view`, `use-account-action`, `use-logout`, `use-history-tab`.
6. **View кабинета:** `list/`, `detail/`, `common/`, скелетон, `account-events-view`, `account-events-page`.
7. **Запись:** `api/` (перенос `access.ts`, `submit-registration`, `registration-reply`), `model/draft`, `model/price`, затем view.
8. **Тесты в манифесте, документы, эталон «после», инварианты структуры.**

Внутри шага код переносится обычным перемещением строк. Переходники-реэкспорты не оставляются, импортёры обновляются напрямую, в том числе `tests/personal-state.mjs`. Git index не трогается.

## Risks / Trade-offs

- [Гидратация: при переносе обращение к `window`/`location`/`Intl` попадёт в рендер, и SSR-разметка разойдётся с клиентской] → правило D3; сравнение SSR-HTML кабинета и карточки до/после; проверка консоли браузера на предупреждения гидратации в `capture.cjs`.
- [SSR кабинета: `getServerSideProps` при переносе в `server.ts` потеряет `Cache-Control` или проверку `path`] → функция переносится без изменений; эталон включает заголовки ответа страницы и 404 для `/me/events/a/b` и `/me/events/Bad_Id`.
- [Порядок эффектов и отмены: при разнесении по хукам изменится момент `abort`, сброса действия или опроса, и появится лишний или пропущенный запрос] → журнал запросов до/после с опросом (5 с), `pagehide`/`pageshow`/`visibilitychange` и отменой во время фонового чтения; `account-cancellation.cjs`, `account-payments.cjs`, `theme-b-personal.cjs`.
- [Идемпотентность записи: при выделении `registration-command` ключ сменится при повторе после потери ответа, и шлюз получит второй платёж] → тест `registration-draft.mjs` на сохранение ключа при `unresolved` и сброс только при отказе по команде; `paid-checkout.cjs` (повтор с тем же ключом); журнал запросов сравнивает совпадение ключей.
- [Разделение `personal-state.ts` или новые файлы `model/` с относительными импортами без расширения не загрузятся в `node --test` (strip-types требует `.ts`)] → чистые модули, проверяемые `node --test`, импортируют соседей с расширением `.ts` (`allowImportingTsExtensions` включён в `tsconfig.json`). Иначе тест падает при запуске, это видно сразу.
- [Новые тесты в манифесте не найдут файлы фич в образе раннера] → копирование `apps/web/features/account-events` и `apps/web/features/registration` в `infra/test/api.Dockerfile`, как уже сделано для `login/model`.
- [Скриншоты различаются из-за окружения, а не кода] → «до» и «после» в одном окружении и одном браузере; при ненулевом различии повторное снятие «до» на той же машине должно дать 0 (калибровка). Иначе сравнение считается непоказательным, и это записывается.
- [oxlint не поддерживает шаблоны `no-restricted-imports` в нужном виде] → отрицательный контроль; запасной вариант — инварианты skill (D5).
- [Чужие незакоммиченные правки в тех же файлах] → перед каждым шагом `git status --short`; изменения пользователя не смешиваются с переносом.

## Migration Plan

Без изменений API, схемы, окружения и зависимостей. Развёртывание — обычная сборка сайта. Откат — возврат change (или его последних шагов): шаги независимы и не меняют данные.

## Open Questions

- Переводить ли позже чтение кабинета на TanStack Query отдельным change (A2) и с каким допустимым изменением повторов и обновления при фокусе? Это техническое решение Кирилла, на этот change не влияет.
- Включать ли в манифест `make test` браузерные сценарии `registration.cjs`, `paid-checkout.cjs`, `group-composition.cjs`, `account-tabs.cjs`, `account-payments.cjs`, `theme-b-personal.cjs`, которые сейчас запускаются вручную? В этом change они запускаются вручную по tasks. Включение — отдельная задача: нужно проверить, работают ли они в окружении `web` раннера с его `WEB_URL`, `ACCOUNT_API_ORIGIN` и Chromium.
- Нужна ли отдельная фича карточки мероприятия (`pages/events/[id].tsx`, `event-posters.tsx`) до защиты? Зависит от остатка времени после этого change.
